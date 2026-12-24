-- What a platform records of calls. One row for each tenant, off at first.
CREATE TABLE "recording_settings" (
    "tenant_id" UUID NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'off',
    "required" BOOLEAN NOT NULL DEFAULT false,
    "transcript" BOOLEAN NOT NULL DEFAULT false,
    "quality" TEXT NOT NULL DEFAULT 'standard',
    "retention_days" INTEGER NOT NULL DEFAULT 90,

    CONSTRAINT "recording_settings_pkey" PRIMARY KEY ("tenant_id"),
    CONSTRAINT "recording_settings_values" CHECK ("mode" IN ('off', 'audio', 'video') AND "quality" IN ('standard', 'low') AND "retention_days" BETWEEN 1 AND 3650 AND ("mode" <> 'off' OR NOT ("required" OR "transcript")))
);
ALTER TABLE "recording_settings" ADD CONSTRAINT "recording_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- "tenants" shows its rows only in this scope.
SELECT set_config('app.scope', 'platform', false);
INSERT INTO "recording_settings" ("tenant_id") SELECT "id" FROM "tenants";
SELECT set_config('app.scope', '', false);

ALTER TABLE "recording_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recording_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "recording_settings"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform')
  WITH CHECK (current_setting('app.scope', true) = 'platform');
GRANT SELECT, INSERT, UPDATE ON "recording_settings" TO kyc_app;

ALTER TABLE "cases" ADD COLUMN "record_calls" BOOLEAN NOT NULL DEFAULT true;

CREATE TYPE "RecordingStatus" AS ENUM ('STARTING', 'RECORDING', 'FINALIZING', 'COMPLETED', 'PARTIAL', 'FAILED', 'DELETED');

-- Exists only when the user agreed, and holds what was agreed.
CREATE TABLE "recordings" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "call_id" UUID NOT NULL,
    "mode" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL,
    "transcript" BOOLEAN NOT NULL,
    "quality" TEXT NOT NULL,
    "retention_days" INTEGER NOT NULL,
    "status" "RecordingStatus" NOT NULL DEFAULT 'STARTING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "delete_after" TIMESTAMPTZ(3),
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "recordings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "recordings_tenant_id_id_key" ON "recordings"("tenant_id", "id");
CREATE UNIQUE INDEX "recordings_tenant_id_call_id_key" ON "recordings"("tenant_id", "call_id");
CREATE INDEX "recordings_case_id_idx" ON "recordings"("case_id");
CREATE INDEX "recordings_status_idx" ON "recordings"("status");
CREATE INDEX "recordings_delete_after_idx" ON "recordings"("delete_after");
ALTER TABLE "recordings" ADD CONSTRAINT "recordings_tenant_id_case_id_fkey" FOREIGN KEY ("tenant_id", "case_id") REFERENCES "cases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "recordings" ADD CONSTRAINT "recordings_tenant_id_call_id_fkey" FOREIGN KEY ("tenant_id", "call_id") REFERENCES "calls"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One file each. It is COMPLETED only after it has been stored and read back.
CREATE TABLE "recording_parts" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "recording_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "room" TEXT NOT NULL,
    "status" "RecordingStatus" NOT NULL DEFAULT 'STARTING',
    "egress_id" TEXT,
    "error" TEXT,
    "started_at" TIMESTAMPTZ(3),
    "duration_ms" INTEGER,
    "size_bytes" INTEGER,
    "sha256" TEXT,
    "pieces" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recording_parts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "recording_parts_complete" CHECK ("status" <> 'COMPLETED' OR ("sha256" IS NOT NULL AND "pieces" IS NOT NULL AND "size_bytes" IS NOT NULL AND "duration_ms" IS NOT NULL AND "started_at" IS NOT NULL))
);
CREATE INDEX "recording_parts_recording_id_idx" ON "recording_parts"("recording_id");
CREATE INDEX "recording_parts_status_next_attempt_at_idx" ON "recording_parts"("status", "next_attempt_at");
ALTER TABLE "recording_parts" ADD CONSTRAINT "recording_parts_tenant_id_recording_id_fkey" FOREIGN KEY ("tenant_id", "recording_id") REFERENCES "recordings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "transcript_lines" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "recording_id" UUID NOT NULL,
    "speaker" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3) NOT NULL,
    "text_enc" BYTEA NOT NULL,
    "confidence" DOUBLE PRECISION,
    "step_type" TEXT,

    CONSTRAINT "transcript_lines_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "transcript_lines_recording_id_started_at_idx" ON "transcript_lines"("recording_id", "started_at");
ALTER TABLE "transcript_lines" ADD CONSTRAINT "transcript_lines_tenant_id_recording_id_fkey" FOREIGN KEY ("tenant_id", "recording_id") REFERENCES "recordings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "recording_access" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "recording_id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recording_access_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "recording_access_recording_id_admin_id_expires_at_idx" ON "recording_access"("recording_id", "admin_id", "expires_at");
ALTER TABLE "recording_access" ADD CONSTRAINT "recording_access_tenant_id_recording_id_fkey" FOREIGN KEY ("tenant_id", "recording_id") REFERENCES "recordings"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "recording_access" ADD CONSTRAINT "recording_access_tenant_id_admin_id_fkey" FOREIGN KEY ("tenant_id", "admin_id") REFERENCES "admins"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The same rule as every other table with a tenant_id (see the core migration).
ALTER TABLE "recordings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recordings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "recordings"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform');
ALTER TABLE "recording_parts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recording_parts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "recording_parts"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform');
ALTER TABLE "transcript_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "transcript_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "transcript_lines"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform');
ALTER TABLE "recording_access" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recording_access" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "recording_access"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform');
GRANT SELECT, INSERT, UPDATE ON "recordings", "recording_parts" TO kyc_app;
-- Words are really deleted when their time has passed. The record of who opened them stays.
GRANT SELECT, INSERT, DELETE ON "transcript_lines" TO kyc_app;
GRANT SELECT, INSERT ON "recording_access" TO kyc_app;
