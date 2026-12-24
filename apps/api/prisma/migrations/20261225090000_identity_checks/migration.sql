-- Movements, spoken declarations, and what was read from a document.
-- AlterTable
ALTER TABLE "workflows" ADD COLUMN "declaration" BOOLEAN;
-- AlterTable
ALTER TABLE "document_fields" ADD COLUMN "calendar" TEXT,
ADD COLUMN "confidence" DOUBLE PRECISION,
ADD COLUMN "evidence_id" UUID;
-- AlterTable
ALTER TABLE "engine_results" ADD COLUMN "evidence_ids" UUID[],
ADD COLUMN "quality" JSONB,
ADD COLUMN "subject" TEXT;
-- CreateTable

CREATE TABLE "declaration_settings" (
    "tenant_id" UUID NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "templates" JSONB NOT NULL DEFAULT '{}',
    "max_seconds" INTEGER NOT NULL DEFAULT 20,
    CONSTRAINT "declaration_settings_pkey" PRIMARY KEY ("tenant_id")
);
-- CreateTable

CREATE TABLE "speech_settings" (
    "tenant_id" UUID NOT NULL,
    "declarations" TEXT NOT NULL DEFAULT 'own',
    "calls_first" TEXT,
    "elevenlabs_permission" TEXT,
    "elevenlabs_keep_nothing" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "speech_settings_pkey" PRIMARY KEY ("tenant_id")
);
-- CreateTable

CREATE TABLE "liveness_challenges" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answered_at" TIMESTAMPTZ(3),
    "outcome" TEXT,
    CONSTRAINT "liveness_challenges_pkey" PRIMARY KEY ("id")
);
-- CreateTable

CREATE TABLE "declarations" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "step_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "language" TEXT NOT NULL,
    "text_enc" BYTEA,
    "name_enc" BYTEA,
    "code_enc" BYTEA,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidence_id" UUID,
    "received_at" TIMESTAMPTZ(3),
    "checked_at" TIMESTAMPTZ(3),
    "seconds" DOUBLE PRECISION,
    "heard_enc" BYTEA,
    "heard_by" TEXT,
    "confidence" DOUBLE PRECISION,
    "code_heard" BOOLEAN,
    "name_heard" BOOLEAN,
    "text_heard" BOOLEAN,
    CONSTRAINT "declarations_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE INDEX "liveness_challenges_step_id_created_at_idx" ON "liveness_challenges"("step_id", "created_at");
-- CreateIndex
CREATE INDEX "declarations_step_id_created_at_idx" ON "declarations"("step_id", "created_at");
-- CreateIndex
CREATE UNIQUE INDEX "declarations_tenant_id_evidence_id_key" ON "declarations"("tenant_id", "evidence_id");
-- AddForeignKey

ALTER TABLE "declaration_settings" ADD CONSTRAINT "declaration_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "speech_settings" ADD CONSTRAINT "speech_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "document_fields" ADD CONSTRAINT "document_fields_tenant_id_evidence_id_fkey" FOREIGN KEY ("tenant_id", "evidence_id") REFERENCES "evidence"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "liveness_challenges" ADD CONSTRAINT "liveness_challenges_tenant_id_case_id_fkey" FOREIGN KEY ("tenant_id", "case_id") REFERENCES "cases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "liveness_challenges" ADD CONSTRAINT "liveness_challenges_tenant_id_step_id_fkey" FOREIGN KEY ("tenant_id", "step_id") REFERENCES "steps"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "liveness_challenges" ADD CONSTRAINT "liveness_challenges_tenant_id_session_id_fkey" FOREIGN KEY ("tenant_id", "session_id") REFERENCES "sessions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "declarations" ADD CONSTRAINT "declarations_tenant_id_case_id_fkey" FOREIGN KEY ("tenant_id", "case_id") REFERENCES "cases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "declarations" ADD CONSTRAINT "declarations_tenant_id_step_id_fkey" FOREIGN KEY ("tenant_id", "step_id") REFERENCES "steps"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "declarations" ADD CONSTRAINT "declarations_tenant_id_session_id_fkey" FOREIGN KEY ("tenant_id", "session_id") REFERENCES "sessions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "declarations" ADD CONSTRAINT "declarations_tenant_id_evidence_id_fkey" FOREIGN KEY ("tenant_id", "evidence_id") REFERENCES "evidence"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- What only these columns can hold, whoever writes them.
ALTER TABLE "declaration_settings" ADD CONSTRAINT "declaration_settings_values" CHECK ("max_seconds" BETWEEN 10 AND 30 AND jsonb_typeof("templates") = 'object');
ALTER TABLE "speech_settings" ADD CONSTRAINT "speech_settings_values" CHECK (
  "declarations" IN ('own', 'elevenlabs') AND ("calls_first" IS NULL OR "calls_first" IN ('azure', 'elevenlabs'))
  -- A declaration holds a name and a voice. It goes to another company only when someone says where the permission is.
  AND ("declarations" = 'own' OR coalesce(length("elevenlabs_permission"), 0) >= 5));
ALTER TABLE "liveness_challenges" ADD CONSTRAINT "liveness_challenges_values" CHECK (
  "position" BETWEEN 1 AND 3 AND "action" IN ('TURN_LEFT', 'TURN_RIGHT', 'LOOK_UP', 'OPEN_MOUTH', 'SMILE')
  AND ("outcome" IS NULL OR "outcome" IN ('MADE', 'NOT_MADE', 'UNCHECKED', 'EXPIRED')) AND (("answered_at" IS NULL) = ("outcome" IS NULL)));
-- One open movement at a time for a step.
CREATE UNIQUE INDEX "liveness_challenges_one_open" ON "liveness_challenges" ("step_id") WHERE "answered_at" IS NULL;

-- The same rule as every other table with a tenant_id (see the core migration).
ALTER TABLE "declaration_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "declaration_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "declaration_settings"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform');
ALTER TABLE "speech_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "speech_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "speech_settings"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform');
ALTER TABLE "liveness_challenges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "liveness_challenges" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "liveness_challenges"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform');
ALTER TABLE "declarations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "declarations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "declarations"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform');
GRANT SELECT, INSERT, UPDATE ON "declaration_settings", "speech_settings", "liveness_challenges", "declarations" TO kyc_app;

-- "tenants" and "workflows" show their rows only in this scope.
SELECT set_config('app.scope', 'platform', false);
INSERT INTO "declaration_settings" ("tenant_id") SELECT "id" FROM "tenants";
INSERT INTO "speech_settings" ("tenant_id") SELECT "id" FROM "tenants";
-- A new version of the standard workflow for every platform. Cases that are open keep the version they began with.
INSERT INTO "workflow_versions" ("id", "tenant_id", "workflow_id", "version", "definition")
SELECT gen_random_uuid(), v."tenant_id", v."workflow_id", v."version" + 1, jsonb_set(v."definition"::jsonb, '{steps}', '[
  {"type": "WELCOME", "maxAttempts": 1}, {"type": "DEVICE_CHECK", "maxAttempts": 1}, {"type": "DOCUMENT_SELECTION", "maxAttempts": 5},
  {"type": "DOCUMENT_FRONT", "maxAttempts": 5}, {"type": "DOCUMENT_BACK", "maxAttempts": 5}, {"type": "DOCUMENT_ANALYSIS", "maxAttempts": 5},
  {"type": "ACTIVE_LIVENESS", "maxAttempts": 5}, {"type": "PASSIVE_LIVENESS", "maxAttempts": 5}, {"type": "FACE_MATCHING", "maxAttempts": 1},
  {"type": "VIDEO_DECLARATION", "maxAttempts": 3}, {"type": "EVIDENCE_VALIDATION", "maxAttempts": 1}]'::jsonb)
FROM "workflow_versions" v JOIN "workflows" w ON w."id" = v."workflow_id"
WHERE w."key" = 'standard_identity_verification' AND v."version" = (SELECT max(x."version") FROM "workflow_versions" x WHERE x."workflow_id" = v."workflow_id");
SELECT set_config('app.scope', '', false);
