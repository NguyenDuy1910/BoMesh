-- Data-preserving upgrade of a database created by v0.1.0 to the schema of v0.2.0 (docs_design/database_architecture.md).
-- Only adds: columns with defaults, one table, wider CHECKs, two trigger functions. No row is rewritten except the old
-- built-in English welcome line, which is cleared. Safe to run again; v0.1.0 keeps running on it except for making
-- conversation links. Run it before the new images start, then sync the permission catalog from the new code:
--   psql -v ON_ERROR_STOP=1 -d bomesh < backend/script/upgrade_from_v0_1_0.sql
--   docker exec bomesh-api python -m bomesh.iam.sync
-- Delete this file once every database that must keep its data has run it.
BEGIN;
SET LOCAL lock_timeout = '10s';

-- Conversations: the assistant mode, and documents in scope.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS mode varchar(63) NOT NULL DEFAULT 'ask';
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS scope_document_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS ck_conversations_conversation_mode_is_a_key;
ALTER TABLE conversations ADD CONSTRAINT ck_conversations_conversation_mode_is_a_key CHECK (mode ~ '^[a-z][a-z0-9-]{0,62}$');

-- Messages: documents read for an answer.
ALTER TABLE message_items DROP CONSTRAINT IF EXISTS ck_message_items_message_item_relation_is_valid;
ALTER TABLE message_items ADD CONSTRAINT ck_message_items_message_item_relation_is_valid CHECK (relation_type IN ('attachment', 'artifact', 'read'));

-- Quizzes while they are written.
ALTER TABLE artifacts ADD COLUMN IF NOT EXISTS quiz_draft jsonb;
ALTER TABLE artifacts DROP CONSTRAINT IF EXISTS ck_artifacts_quiz_draft_matches_kind;
ALTER TABLE artifacts ADD CONSTRAINT ck_artifacts_quiz_draft_matches_kind CHECK (quiz_draft IS NULL OR kind = 'quiz');

-- Links to a conversation or an artifact: what each took, and who may open it. A conversation link of v0.1.0 took nothing,
-- so it has no equivalent: the script stops instead of guessing.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'resource_shares' AND column_name = 'content_at')
     AND EXISTS (SELECT 1 FROM resource_shares WHERE conversation_id IS NOT NULL) THEN
    RAISE EXCEPTION 'resource_shares holds conversation links of v0.1.0: settle them before the upgrade';
  END IF;
END $$;
ALTER TABLE resource_shares ADD COLUMN IF NOT EXISTS invited_emails varchar(255)[] NOT NULL DEFAULT '{}';
ALTER TABLE resource_shares ADD COLUMN IF NOT EXISTS message_ids uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE resource_shares ADD COLUMN IF NOT EXISTS artifact_revision integer;
ALTER TABLE resource_shares ADD COLUMN IF NOT EXISTS content_at timestamptz;
ALTER TABLE resource_shares DROP CONSTRAINT IF EXISTS ck_resource_shares_resource_share_audience_is_valid;
ALTER TABLE resource_shares ADD CONSTRAINT ck_resource_shares_resource_share_audience_is_valid CHECK (audience IN ('workspace', 'people', 'anyone', 'public', 'invited'));
ALTER TABLE resource_shares DROP CONSTRAINT IF EXISTS ck_resource_shares_artifact_link_pins_a_revision;
ALTER TABLE resource_shares ADD CONSTRAINT ck_resource_shares_artifact_link_pins_a_revision CHECK (artifact_revision IS NULL OR (artifact_revision >= 1 AND item_id IS NOT NULL AND kind = 'share'));
ALTER TABLE resource_shares DROP CONSTRAINT IF EXISTS ck_resource_shares_conversation_link_names_messages;
ALTER TABLE resource_shares ADD CONSTRAINT ck_resource_shares_conversation_link_names_messages CHECK ((conversation_id IS NOT NULL) = (cardinality(message_ids) > 0));
ALTER TABLE resource_shares DROP CONSTRAINT IF EXISTS ck_resource_shares_invited_audience_names_emails;
ALTER TABLE resource_shares ADD CONSTRAINT ck_resource_shares_invited_audience_names_emails CHECK ((audience = 'invited') = (cardinality(invited_emails) > 0));
ALTER TABLE resource_shares DROP CONSTRAINT IF EXISTS ck_resource_shares_link_audience_takes_content;
ALTER TABLE resource_shares ADD CONSTRAINT ck_resource_shares_link_audience_takes_content CHECK ((audience IN ('public', 'invited')) = (conversation_id IS NOT NULL OR artifact_revision IS NOT NULL) AND (audience IN ('public', 'invited')) = (content_at IS NOT NULL));

-- Reference checks that know the new columns (db/models/triggers.py).
CREATE OR REPLACE FUNCTION public.bomesh_validate_conversations_owner()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$

DECLARE
  v_creator uuid;
BEGIN
  SELECT user_id INTO v_creator FROM access_sessions WHERE id = NEW.created_by_session_id;
  IF v_creator IS DISTINCT FROM NEW.owner_user_id THEN
    RAISE EXCEPTION 'Conversation creator session must belong to its owner';
  END IF;
  IF TG_OP = 'INSERT' AND NOT bomesh_is_active_member(NEW.owner_user_id, NEW.tenant_id) THEN
    RAISE EXCEPTION 'Conversation owner must be an active member of its tenant';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(NEW.scope_collection_ids) AS scope(id)
    WHERE NOT bomesh_is_item(scope.id, NEW.tenant_id, 'collection')
  ) THEN
    RAISE EXCEPTION 'Conversation scope collections must be Collections of its tenant';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(NEW.scope_space_ids) AS scope(id)
    WHERE NOT bomesh_is_space(scope.id, NEW.tenant_id)
  ) THEN
    RAISE EXCEPTION 'Conversation scope spaces must be spaces of its tenant';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(NEW.scope_document_ids) AS scope(id)
    WHERE NOT bomesh_is_item(scope.id, NEW.tenant_id, 'document')
  ) THEN
    RAISE EXCEPTION 'Conversation scope documents must be Documents of its tenant';
  END IF;
  RETURN NEW;
END;

$function$

;
CREATE OR REPLACE FUNCTION public.bomesh_validate_resource_shares_references()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$

DECLARE
  v_item record;
  v_role record;
  v_scope text := 'tenant';
BEGIN
  IF NEW.item_id IS NOT NULL THEN
    SELECT * INTO v_item FROM items WHERE id = NEW.item_id;
    IF v_item.tenant_id IS DISTINCT FROM NEW.tenant_id THEN
      RAISE EXCEPTION 'Resource share item must belong to the share tenant';
    END IF;
    IF NEW.kind = 'invite'
       AND (v_item.item_kind <> 'collection' OR v_item.item_type <> 'standard') THEN
      RAISE EXCEPTION 'an invite targets a standard Collection, never a document or a system Collection';
    END IF;
    IF NEW.artifact_revision IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM artifacts WHERE item_id = NEW.item_id) THEN
      RAISE EXCEPTION 'only a share of an artifact pins an artifact revision';
    END IF;
    v_scope := 'collection';
  ELSIF NEW.space_id IS NOT NULL THEN
    IF NOT bomesh_is_space(NEW.space_id, NEW.tenant_id) THEN
      RAISE EXCEPTION 'Resource share space must belong to the share tenant';
    END IF;
    v_scope := 'space';
  ELSIF NEW.conversation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM conversations WHERE id = NEW.conversation_id AND tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Resource share conversation must belong to the share tenant';
  END IF;
  IF NEW.role_id IS NOT NULL THEN
    SELECT * INTO v_role FROM roles WHERE id = NEW.role_id;
    IF v_role.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'an invite grants a live Role';
    END IF;
    IF v_role.tenant_id IS NULL AND v_role.scope_type <> v_scope THEN
      RAISE EXCEPTION 'an invite Role scope must match its target scope';
    END IF;
    IF v_role.tenant_id IS NOT NULL AND v_role.tenant_id <> NEW.tenant_id THEN
      RAISE EXCEPTION 'an invite grants a custom Role of its own tenant';
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(NEW.recipient_user_ids) AS recipient(user_id)
    WHERE NOT bomesh_is_active_member(recipient.user_id, NEW.tenant_id)
  ) THEN
    RAISE EXCEPTION 'Resource share recipients must be active members of the share tenant';
  END IF;
  RETURN NEW;
END;

$function$

;
DROP TRIGGER IF EXISTS trg_conversations_owner ON conversations;
CREATE TRIGGER trg_conversations_owner BEFORE INSERT OR UPDATE OF tenant_id, owner_user_id, created_by_session_id, scope_collection_ids, scope_space_ids, scope_document_ids ON conversations FOR EACH ROW EXECUTE FUNCTION bomesh_validate_conversations_owner();
DROP TRIGGER IF EXISTS trg_resource_shares_references ON resource_shares;
CREATE TRIGGER trg_resource_shares_references BEFORE INSERT OR UPDATE OF tenant_id, kind, item_id, space_id, conversation_id, role_id, recipient_user_ids, artifact_revision ON resource_shares FOR EACH ROW WHEN (NEW.revoked_at IS NULL) EXECUTE FUNCTION bomesh_validate_resource_shares_references();

-- AI use and monthly limits.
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

-- The old built-in English welcome line: unset now means the client greets in the reader's language.
UPDATE workspace_assistant_settings SET welcome_message = '' WHERE welcome_message = 'How can I help you today?';
COMMIT;
