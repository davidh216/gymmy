-- One-off SQL run by the Supabase workflow on a commit whose message contains the db-sql marker.
-- Replace the contents with what needs to run, then put it back to this no-op in the next commit,
-- so a marker typed by accident can't re-run an old fix. Git history keeps a record of everything run.
select 'nothing to run' as run_sql;
