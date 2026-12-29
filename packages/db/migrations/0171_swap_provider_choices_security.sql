-- Swap S-3a (ADR 0063). Which services and routes the platform may choose from: a GLOBAL table, read by the app
-- role. Only the platform's own account (ADR 0031) adds a choice, and none is ever changed. False for anybody else.
GRANT SELECT ON swap_provider_choices TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON swap_provider_choices TO defigents_operator;
--> statement-breakpoint
CREATE FUNCTION app.choose_swap_provider(p_provider text, p_enabled boolean) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    IF NOT app.invite_allowed() THEN
      RETURN false;
    END IF;
    INSERT INTO public.swap_provider_choices (provider, enabled) VALUES (p_provider, p_enabled);
    RETURN true;
  END
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_operator;
--> statement-breakpoint
ALTER FUNCTION app.choose_swap_provider(text, boolean) OWNER TO defigents_operator;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_operator;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.choose_swap_provider(text, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.choose_swap_provider(text, boolean) TO defigents_app;
