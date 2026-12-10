-- Fase 2 A8c (ADR 0038): the radar. airdrop_candidates is GLOBAL like the rest of the catalog: the app
-- role only reads it. The worker writes it through airdrop_save_reading (replaced in place: owner,
-- grants and the revoke from PUBLIC stay as migration 0078 set them) and airdrop_adopt_proposals; the
-- platform's own account decides through the last three functions, which answer nobody else.
GRANT SELECT ON airdrop_candidates TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON airdrop_candidates TO defigents_curator;
--> statement-breakpoint
-- What the model read in a pending post. Input: [{ project_id, candidate_id, name, project }]. A
-- proposal goes to its card when the card exists; else it is a signal of its candidate, or of a new
-- candidate when the one given is gone or already a card. Returns the proposals stored; null when
-- the post is not pending (already read by another run).
CREATE OR REPLACE FUNCTION app.airdrop_save_reading(p_source text, p_post_id integer, p_kind text, p_summary text,
                                                    p_proposals jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    written integer := 0;
    x record;
    v_project uuid;
    v_candidate uuid;
  BEGIN
    UPDATE public.airdrop_posts
       SET state = 'read', kind = left(p_kind, 40), summary = left(p_summary, 1000), read_at = now(),
           last_error = NULL
     WHERE source = p_source AND post_id = p_post_id AND state = 'pending';
    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    FOR x IN
      SELECT r.project_id, r.candidate_id, r.name, r.project
        FROM jsonb_to_recordset(p_proposals) AS r(project_id uuid, candidate_id uuid, name text, project jsonb)
       WHERE length(r.name) BETWEEN 1 AND 80 AND jsonb_typeof(r.project) = 'object'
    LOOP
      SELECT p.id INTO v_project FROM public.airdrop_projects p WHERE p.id = x.project_id;
      v_candidate := NULL;
      IF v_project IS NULL THEN
        SELECT c.id INTO v_candidate FROM public.airdrop_candidates c WHERE c.id = x.candidate_id AND c.state <> 'card';
        IF v_candidate IS NULL THEN
          INSERT INTO public.airdrop_candidates (name) VALUES (x.name) RETURNING id INTO v_candidate;
        END IF;
      END IF;
      INSERT INTO public.airdrop_proposals (source, post_id, project_id, candidate_id, name, project)
      VALUES (p_source, p_post_id, v_project, v_candidate, x.name, x.project);
      written := written + 1;
    END LOOP;
    RETURN written;
  END
  $$;
--> statement-breakpoint
-- Open proposals for a new card from before the radar, grouped by the worker: they become the signals
-- of the candidate given (one not yet a card) or of a new one named p_name. Returns the candidate;
-- null when none of the proposals is still such a proposal.
CREATE FUNCTION app.airdrop_adopt_proposals(p_ids uuid[], p_candidate uuid, p_name text) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_candidate uuid;
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.airdrop_proposals
                    WHERE id = ANY (p_ids) AND state = 'open' AND project_id IS NULL AND candidate_id IS NULL) THEN
      RETURN NULL;
    END IF;
    SELECT c.id INTO v_candidate FROM public.airdrop_candidates c WHERE c.id = p_candidate AND c.state <> 'card';
    IF v_candidate IS NULL THEN
      IF length(coalesce(p_name, '')) NOT BETWEEN 1 AND 80 THEN
        RETURN NULL;
      END IF;
      INSERT INTO public.airdrop_candidates (name) VALUES (p_name) RETURNING id INTO v_candidate;
    END IF;
    UPDATE public.airdrop_proposals SET candidate_id = v_candidate
     WHERE id = ANY (p_ids) AND state = 'open' AND project_id IS NULL AND candidate_id IS NULL;
    RETURN v_candidate;
  END
  $$;
--> statement-breakpoint
-- The operator's decision on a candidate (new, analyze, watch, ignored; null keeps it) and note (null
-- keeps it). A candidate that became a card keeps its state. False when the caller is not the
-- platform's own account or nothing matched.
CREATE FUNCTION app.airdrop_set_candidate(p_id uuid, p_state text, p_note text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() OR (p_state IS NOT NULL AND p_state NOT IN ('new', 'analyze', 'watch', 'ignored')) THEN
      RETURN false;
    END IF;
    UPDATE public.airdrop_candidates
       SET state_at = CASE WHEN coalesce(p_state, state) <> state THEN now() ELSE state_at END,
           state = coalesce(p_state, state),
           note = coalesce(p_note, note)
     WHERE id = p_id AND (p_state IS NULL OR state <> 'card');
    RETURN FOUND;
  END
  $$;
--> statement-breakpoint
-- A candidate that is the same project as another candidate or as a card: its signals move there (to
-- a card they become news to review), its note is added to the other candidate's, and it is removed.
-- Exactly one target. False when the caller is not the platform's own account or a side is missing.
CREATE FUNCTION app.airdrop_merge_candidate(p_id uuid, p_candidate uuid, p_project uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  DECLARE
    v_note text;
  BEGIN
    IF NOT app.invite_allowed() OR (p_candidate IS NULL) = (p_project IS NULL) OR p_candidate = p_id THEN
      RETURN false;
    END IF;
    SELECT c.note INTO v_note FROM public.airdrop_candidates c WHERE c.id = p_id AND c.state <> 'card' FOR UPDATE;
    IF NOT FOUND THEN
      RETURN false;
    END IF;
    IF p_candidate IS NOT NULL THEN
      UPDATE public.airdrop_candidates
         SET note = left(concat_ws(E'\n', nullif(note, ''), nullif(v_note, '')), 2000)
       WHERE id = p_candidate AND state <> 'card';
      IF NOT FOUND THEN
        RETURN false;
      END IF;
      UPDATE public.airdrop_proposals SET candidate_id = p_candidate WHERE candidate_id = p_id;
    ELSE
      IF NOT EXISTS (SELECT 1 FROM public.airdrop_projects WHERE id = p_project) THEN
        RETURN false;
      END IF;
      UPDATE public.airdrop_proposals SET project_id = p_project, candidate_id = NULL WHERE candidate_id = p_id;
    END IF;
    DELETE FROM public.airdrop_candidates WHERE id = p_id;
    RETURN true;
  END
  $$;
--> statement-breakpoint
-- A card was written from a candidate (A8d): the candidate is closed on it, and its open signals are
-- approved into it, so that the replies to those posts update the card. False when the caller is not
-- the platform's own account or a side is missing.
CREATE FUNCTION app.airdrop_candidate_to_card(p_id uuid, p_project uuid) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() OR NOT EXISTS (SELECT 1 FROM public.airdrop_projects WHERE id = p_project) THEN
      RETURN false;
    END IF;
    UPDATE public.airdrop_candidates
       SET state = 'card', state_at = now(), project_id = p_project
     WHERE id = p_id;
    IF NOT FOUND THEN
      RETURN false;
    END IF;
    UPDATE public.airdrop_proposals SET state = 'approved', decided_at = now(), project_id = p_project
     WHERE candidate_id = p_id AND state = 'open';
    RETURN true;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_adopt_proposals(uuid[], uuid, text) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_set_candidate(uuid, text, text) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_merge_candidate(uuid, uuid, uuid) OWNER TO defigents_curator;
--> statement-breakpoint
ALTER FUNCTION app.airdrop_candidate_to_card(uuid, uuid) OWNER TO defigents_curator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_curator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.airdrop_adopt_proposals(uuid[], uuid, text), app.airdrop_set_candidate(uuid, text, text),
  app.airdrop_merge_candidate(uuid, uuid, uuid), app.airdrop_candidate_to_card(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.airdrop_adopt_proposals(uuid[], uuid, text), app.airdrop_set_candidate(uuid, text, text),
  app.airdrop_merge_candidate(uuid, uuid, uuid), app.airdrop_candidate_to_card(uuid, uuid) TO defigents_app;
