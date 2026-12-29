-- Data-preserving upgrade for a database created before AI quotas (database_architecture.md "AI usage and quotas").
-- Adds three nullable columns and one table; clears the old built-in English welcome line. Run once, then sync the permission catalog
-- (command below), then delete this file:
--   docker exec -i bomesh-postgres-1 sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < backend/script/upgrade_ai_quota.sql
--   cd backend && uv run python -c 'import asyncio; from dotenv import load_dotenv; load_dotenv("../.env"); from bomesh.db.engine import get_session_factory, transaction_scope; from bomesh.iam.sync import sync_catalog; exec("async def go():\n async with transaction_scope(get_session_factory()) as s: await sync_catalog(s)"); asyncio.run(go())'
BEGIN;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS monthly_ai_token_limit bigint;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS member_monthly_ai_token_limit bigint;
ALTER TABLE tenant_memberships ADD COLUMN IF NOT EXISTS monthly_ai_token_limit bigint;
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS ck_tenants_monthly_ai_token_limit_is_valid;
ALTER TABLE tenants ADD CONSTRAINT ck_tenants_monthly_ai_token_limit_is_valid CHECK (monthly_ai_token_limit >= 0);
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS ck_tenants_member_monthly_ai_token_limit_is_valid;
ALTER TABLE tenants ADD CONSTRAINT ck_tenants_member_monthly_ai_token_limit_is_valid CHECK (member_monthly_ai_token_limit >= 0);
ALTER TABLE tenant_memberships DROP CONSTRAINT IF EXISTS ck_tenant_memberships_monthly_ai_token_limit_is_valid;
ALTER TABLE tenant_memberships ADD CONSTRAINT ck_tenant_memberships_monthly_ai_token_limit_is_valid CHECK (monthly_ai_token_limit >= 0);
CREATE TABLE IF NOT EXISTS ai_usage_days (
	usage_date DATE NOT NULL, 
	tenant_id UUID, 
	user_id UUID, 
	provider VARCHAR(32) NOT NULL, 
	model VARCHAR(255) NOT NULL, 
	purpose VARCHAR(32) NOT NULL, 
	request_count BIGINT DEFAULT '0' NOT NULL, 
	input_tokens BIGINT DEFAULT '0' NOT NULL, 
	cached_input_tokens BIGINT DEFAULT '0' NOT NULL, 
	output_tokens BIGINT DEFAULT '0' NOT NULL, 
	cost_usd NUMERIC(14, 6), 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	id UUID NOT NULL, 
	CONSTRAINT pk_ai_usage_days PRIMARY KEY (id), 
	CONSTRAINT ck_ai_usage_days_provider_is_valid CHECK (provider IN ('openai', 'openrouter', 'opencode')), 
	CONSTRAINT ck_ai_usage_days_purpose_is_valid CHECK (purpose IN ('chat', 'quiz', 'report', 'search', 'document_processing', 'other')), 
	CONSTRAINT fk_ai_usage_days_tenant_id_tenants FOREIGN KEY(tenant_id) REFERENCES tenants (id), 
	CONSTRAINT fk_ai_usage_days_user_id_users FOREIGN KEY(user_id) REFERENCES users (id)
);
CREATE INDEX IF NOT EXISTS ix_ai_usage_days_usage_date ON ai_usage_days (usage_date);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_usage_days_key ON ai_usage_days (tenant_id, usage_date, user_id, provider, model, purpose) NULLS NOT DISTINCT;
-- The old built-in English welcome line, stored whenever another assistant setting was saved: unset now means the client greets.
UPDATE workspace_assistant_settings SET welcome_message = '' WHERE welcome_message = 'How can I help you today?';
COMMIT;
