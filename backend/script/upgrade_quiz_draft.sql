-- Data-preserving upgrade for a database created before artifacts.quiz_draft (item_model.md section 5, row 58).
-- Adds one nullable column and its CHECK; touches no row. Run once, then delete this file:
--   docker exec -i bomesh-postgres-1 sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < backend/script/upgrade_quiz_draft.sql
BEGIN;
ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS quiz_draft jsonb;
ALTER TABLE artifacts DROP CONSTRAINT IF EXISTS ck_artifacts_quiz_draft_matches_kind;
ALTER TABLE artifacts ADD CONSTRAINT ck_artifacts_quiz_draft_matches_kind CHECK (quiz_draft IS NULL OR kind = 'quiz');
COMMIT;
