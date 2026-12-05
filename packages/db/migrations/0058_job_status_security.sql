-- job_status is global and technical (ADR 0031): the app role only reads it; the worker records
-- each run of a job through app.record_job_run, owned by defigents_scheduler.
GRANT SELECT ON job_status TO defigents_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON job_status TO defigents_scheduler;
--> statement-breakpoint
-- One run of a job: its row keeps the last run, the last success and failure, and the counts.
CREATE FUNCTION app.record_job_run(p_job text, p_queue text, p_started_at timestamptz, p_finished_at timestamptz,
                                   p_ok boolean, p_result bigint, p_error text) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    INSERT INTO public.job_status AS s (job, queue, last_started_at, last_finished_at, last_ok, last_result,
                                        last_error, last_success_at, last_failure_at, runs, failures)
    VALUES (left(p_job, 100), left(p_queue, 100), p_started_at, p_finished_at, p_ok, p_result,
            CASE WHEN p_ok THEN NULL ELSE left(p_error, 500) END,
            CASE WHEN p_ok THEN p_finished_at END, CASE WHEN p_ok THEN NULL ELSE p_finished_at END,
            1, CASE WHEN p_ok THEN 0 ELSE 1 END)
    ON CONFLICT (job) DO UPDATE SET
      queue = EXCLUDED.queue,
      last_started_at = EXCLUDED.last_started_at,
      last_finished_at = EXCLUDED.last_finished_at,
      last_ok = EXCLUDED.last_ok,
      last_result = EXCLUDED.last_result,
      last_error = EXCLUDED.last_error,
      last_success_at = coalesce(EXCLUDED.last_success_at, s.last_success_at),
      last_failure_at = coalesce(EXCLUDED.last_failure_at, s.last_failure_at),
      runs = s.runs + 1,
      failures = s.failures + EXCLUDED.failures
  $$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA app TO defigents_scheduler;
--> statement-breakpoint
ALTER FUNCTION app.record_job_run(text, text, timestamptz, timestamptz, boolean, bigint, text) OWNER TO defigents_scheduler;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA app FROM defigents_scheduler;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app.record_job_run(text, text, timestamptz, timestamptz, boolean, bigint, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.record_job_run(text, text, timestamptz, timestamptz, boolean, bigint, text) TO defigents_app;
