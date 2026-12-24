-- Signals from platforms, the rules that answer them, and what each rule did.
CREATE TYPE "CasePriority" AS ENUM ('HIGH', 'NORMAL', 'LOW');
ALTER TABLE "cases" ADD COLUMN "priority" "CasePriority" NOT NULL DEFAULT 'NORMAL', ADD COLUMN "assigned_to_id" UUID,
  ADD COLUMN "escalated_at" TIMESTAMPTZ(3), ADD COLUMN "escalated_by_id" UUID, ADD COLUMN "escalation_reason" TEXT;
ALTER TABLE "cases" ADD CONSTRAINT "cases_tenant_id_assigned_to_id_fkey" FOREIGN KEY ("tenant_id", "assigned_to_id") REFERENCES "admins"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cases" ADD CONSTRAINT "cases_tenant_id_escalated_by_id_fkey" FOREIGN KEY ("tenant_id", "escalated_by_id") REFERENCES "admins"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "cases_tenant_id_created_at_idx" ON "cases"("tenant_id", "created_at");

CREATE TABLE "signals" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "source_event_id" TEXT NOT NULL,
    "external_user_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "facts_enc" BYTEA,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "signals_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "rules" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "priority" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "rules_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "rule_versions" (
    "rule_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" UUID NOT NULL,
    "definition" JSONB NOT NULL,
    "saved_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "rule_versions_pkey" PRIMARY KEY ("rule_id", "version")
);
CREATE TABLE "rule_runs" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "signal_id" UUID NOT NULL,
    "rule_id" UUID NOT NULL,
    "rule_version" INTEGER NOT NULL,
    "external_user_id" UUID NOT NULL,
    "outcome" TEXT NOT NULL,
    "code" TEXT,
    "case_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_id" UUID,
    "note_enc" BYTEA,
    CONSTRAINT "rule_runs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "signals_tenant_id_source_event_id_key" ON "signals"("tenant_id", "source_event_id");
CREATE UNIQUE INDEX "signals_tenant_id_id_key" ON "signals"("tenant_id", "id");
CREATE INDEX "signals_tenant_id_created_at_idx" ON "signals"("tenant_id", "created_at");
CREATE UNIQUE INDEX "rules_tenant_id_id_key" ON "rules"("tenant_id", "id");
CREATE UNIQUE INDEX "rules_tenant_id_name_key" ON "rules"("tenant_id", "name");
CREATE UNIQUE INDEX "rule_runs_signal_id_rule_id_key" ON "rule_runs"("signal_id", "rule_id");
CREATE INDEX "rule_runs_tenant_id_created_at_idx" ON "rule_runs"("tenant_id", "created_at");
CREATE INDEX "rule_runs_rule_id_external_user_id_created_at_idx" ON "rule_runs"("rule_id", "external_user_id", "created_at");

ALTER TABLE "signals" ADD CONSTRAINT "signals_tenant_id_external_user_id_fkey" FOREIGN KEY ("tenant_id", "external_user_id") REFERENCES "external_users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rules" ADD CONSTRAINT "rules_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_tenant_id_rule_id_fkey" FOREIGN KEY ("tenant_id", "rule_id") REFERENCES "rules"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rule_versions" ADD CONSTRAINT "rule_versions_tenant_id_saved_by_id_fkey" FOREIGN KEY ("tenant_id", "saved_by_id") REFERENCES "admins"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rule_runs" ADD CONSTRAINT "rule_runs_tenant_id_signal_id_fkey" FOREIGN KEY ("tenant_id", "signal_id") REFERENCES "signals"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rule_runs" ADD CONSTRAINT "rule_runs_tenant_id_rule_id_fkey" FOREIGN KEY ("tenant_id", "rule_id") REFERENCES "rules"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rule_runs" ADD CONSTRAINT "rule_runs_tenant_id_external_user_id_fkey" FOREIGN KEY ("tenant_id", "external_user_id") REFERENCES "external_users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rule_runs" ADD CONSTRAINT "rule_runs_tenant_id_case_id_fkey" FOREIGN KEY ("tenant_id", "case_id") REFERENCES "cases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rule_runs" ADD CONSTRAINT "rule_runs_tenant_id_closed_by_id_fkey" FOREIGN KEY ("tenant_id", "closed_by_id") REFERENCES "admins"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "cases" ADD CONSTRAINT "cases_escalation" CHECK (("escalated_at" IS NULL) = ("escalated_by_id" IS NULL) AND ("escalated_at" IS NULL) = ("escalation_reason" IS NULL));
ALTER TABLE "rules" ADD CONSTRAINT "rules_values" CHECK ("mode" IN ('off', 'watch', 'on') AND "priority" BETWEEN 1 AND 1000);
-- No outcome that decides about a person: a rule can only ask for a check.
ALTER TABLE "rule_runs" ADD CONSTRAINT "rule_runs_values" CHECK (
  "outcome" IN ('CASE_CREATED', 'CASE_OPEN', 'COOLDOWN', 'INVESTIGATE', 'WATCHED', 'FAILED')
  AND ("outcome" NOT IN ('CASE_CREATED', 'CASE_OPEN') OR "case_id" IS NOT NULL)
  AND ("closed_at" IS NULL) = ("closed_by_id" IS NULL));

-- Officers, the services each platform uses, whether they answer, and what calls used.
CREATE TABLE "provider_settings" (
    "tenant_id" UUID NOT NULL,
    "language_model" JSONB NOT NULL DEFAULT '[]',
    "hearing" JSONB NOT NULL DEFAULT '[]',
    "speaking" JSONB NOT NULL DEFAULT '[]',
    "answer_tokens" INTEGER,
    "checks" TEXT NOT NULL DEFAULT 'own',
    CONSTRAINT "provider_settings_pkey" PRIMARY KEY ("tenant_id")
);
CREATE TABLE "provider_status" (
    "name" TEXT NOT NULL,
    "configured" BOOLEAN,
    "code" TEXT,
    "offers" JSONB NOT NULL DEFAULT '{}',
    "asked_at" TIMESTAMPTZ(3),
    "checked_at" TIMESTAMPTZ(3),
    CONSTRAINT "provider_status_pkey" PRIMARY KEY ("name")
);
CREATE TABLE "officers" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL,
    "position" INTEGER NOT NULL,
    "voices" JSONB NOT NULL,
    "workflows" TEXT[],
    "avatar" TEXT,
    "manner" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "officers_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "usage_records" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "call_id" UUID,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "usage_records_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "cost_settings" (
    "tenant_id" UUID NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EUR',
    "monthly_budget" DOUBLE PRECISION,
    "monthly_fixed" DOUBLE PRECISION,
    "warned_month" TEXT,
    "warned_percent" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "cost_settings_pkey" PRIMARY KEY ("tenant_id")
);
CREATE TABLE "prices" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "price" DOUBLE PRECISION NOT NULL,
    "valid_from" DATE NOT NULL,
    CONSTRAINT "prices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "prices_tenant_id_provider_model_unit_valid_from_key" ON "prices"("tenant_id", "provider", "model", "unit", "valid_from");
ALTER TABLE "cost_settings" ADD CONSTRAINT "cost_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "cost_settings" ADD CONSTRAINT "cost_settings_values" CHECK (length("currency") = 3 AND ("monthly_budget" IS NULL OR "monthly_budget" > 0) AND ("monthly_fixed" IS NULL OR "monthly_fixed" >= 0));
ALTER TABLE "prices" ADD CONSTRAINT "prices_values" CHECK ("price" >= 0);
ALTER TABLE "calls" ADD COLUMN "officer_id" UUID;
CREATE UNIQUE INDEX "officers_tenant_id_id_key" ON "officers"("tenant_id", "id");
CREATE UNIQUE INDEX "officers_tenant_id_title_key" ON "officers"("tenant_id", "title");
CREATE UNIQUE INDEX "usage_records_call_id_provider_model_unit_key" ON "usage_records"("call_id", "provider", "model", "unit");
CREATE INDEX "usage_records_tenant_id_created_at_idx" ON "usage_records"("tenant_id", "created_at");
CREATE INDEX "usage_records_tenant_id_case_id_idx" ON "usage_records"("tenant_id", "case_id");
ALTER TABLE "provider_settings" ADD CONSTRAINT "provider_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "officers" ADD CONSTRAINT "officers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_tenant_id_case_id_fkey" FOREIGN KEY ("tenant_id", "case_id") REFERENCES "cases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_tenant_id_call_id_fkey" FOREIGN KEY ("tenant_id", "call_id") REFERENCES "calls"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "calls" ADD CONSTRAINT "calls_tenant_id_officer_id_fkey" FOREIGN KEY ("tenant_id", "officer_id") REFERENCES "officers"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "provider_settings" ADD CONSTRAINT "provider_settings_values" CHECK ("checks" IN ('own', 'person') AND ("answer_tokens" IS NULL OR "answer_tokens" BETWEEN 100 AND 4000));
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_values" CHECK ("amount" >= 0);

CREATE TABLE "report_settings" (
    "tenant_id" UUID NOT NULL,
    "writer" TEXT NOT NULL DEFAULT 'own',
    "outside_permission" TEXT,
    "language" TEXT NOT NULL DEFAULT 'en',
    CONSTRAINT "report_settings_pkey" PRIMARY KEY ("tenant_id"),
    CONSTRAINT "report_settings_values" CHECK ("writer" IN ('own', 'outside', 'none') AND ("writer" <> 'outside' OR coalesce(length("outside_permission"), 0) >= 5))
);
CREATE TABLE "reports" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "language" TEXT NOT NULL,
    "text_status" TEXT NOT NULL,
    "text_enc" BYTEA,
    "dropped" INTEGER NOT NULL DEFAULT 0,
    "model" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "reports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reports_values" CHECK ("text_status" IN ('WAITING', 'WRITTEN', 'OFF', 'FAILED') AND ("text_enc" IS NOT NULL) = ("text_status" = 'WRITTEN'))
);
CREATE UNIQUE INDEX "reports_tenant_id_case_id_version_key" ON "reports"("tenant_id", "case_id", "version");
ALTER TABLE "report_settings" ADD CONSTRAINT "report_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reports" ADD CONSTRAINT "reports_tenant_id_case_id_fkey" FOREIGN KEY ("tenant_id", "case_id") REFERENCES "cases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row security also holds for the owner of the tables. Without this, a role that is not a superuser would copy nothing.
SELECT set_config('app.scope', 'platform', false);
-- "Who speaks first in calls" becomes part of the services. The choice that a platform has made stays: the other service still takes over.
INSERT INTO "provider_settings" ("tenant_id", "hearing", "speaking")
SELECT "tenant_id", o, o FROM (
  SELECT "tenant_id", CASE "calls_first"
    WHEN 'azure' THEN '[{"provider":"azure","model":null},{"provider":"elevenlabs","model":null}]'::jsonb
    WHEN 'elevenlabs' THEN '[{"provider":"elevenlabs","model":null},{"provider":"azure","model":null}]'::jsonb
    ELSE '[]'::jsonb END AS o
  FROM "speech_settings") s;
INSERT INTO "cost_settings" ("tenant_id") SELECT "id" FROM "tenants";
INSERT INTO "report_settings" ("tenant_id") SELECT "id" FROM "tenants";
ALTER TABLE "speech_settings" DROP CONSTRAINT "speech_settings_values";
ALTER TABLE "speech_settings" DROP COLUMN "calls_first";
ALTER TABLE "speech_settings" ADD CONSTRAINT "speech_settings_values" CHECK (
  "declarations" IN ('own', 'elevenlabs') AND ("declarations" = 'own' OR coalesce(length("elevenlabs_permission"), 0) >= 5));

DO $$
DECLARE t TEXT;
BEGIN
  -- The same rule as every other table with a tenant_id (see the core migration).
  FOREACH t IN ARRAY ARRAY['signals', 'rules', 'rule_versions', 'rule_runs', 'provider_settings', 'officers', 'usage_records', 'cost_settings', 'prices', 'report_settings', 'reports'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid OR current_setting(''app.scope'', true) = ''platform'') WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid OR current_setting(''app.scope'', true) = ''platform'')', t);
  END LOOP;
  -- So far only the operator could write these two. Now a platform's administrators set them on a page: their own row, never another one.
  FOREACH t IN ARRAY ARRAY['call_settings', 'recording_settings'] LOOP
    EXECUTE format('ALTER POLICY tenant_isolation ON %I WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid OR current_setting(''app.scope'', true) = ''platform'')', t);
  END LOOP;
END $$;
SELECT set_config('app.scope', '', false);
GRANT SELECT, INSERT, UPDATE ON "signals", "rules", "rule_runs", "provider_settings", "provider_status", "officers", "usage_records", "cost_settings", "prices", "report_settings", "reports" TO kyc_app;
-- A saved version never changes.
GRANT SELECT, INSERT ON "rule_versions" TO kyc_app;
