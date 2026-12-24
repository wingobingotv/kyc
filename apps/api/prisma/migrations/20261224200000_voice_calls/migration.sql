-- Which kinds of call a platform may use. Guided mode is always there: it is what every call falls back to.
ALTER TABLE "tenants" ADD COLUMN "call_modes" TEXT[] NOT NULL DEFAULT ARRAY['guided']::TEXT[];

CREATE TYPE "CallStatus" AS ENUM ('STARTING', 'ACTIVE', 'ENDED', 'FAILED');

-- That a call took place, and why it ended. Never what was said.
CREATE TABLE "calls" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "status" "CallStatus" NOT NULL DEFAULT 'STARTING',
    "language" TEXT NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "end_reason" TEXT,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),

    CONSTRAINT "calls_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "calls_token_hash_key" ON "calls"("token_hash");
CREATE UNIQUE INDEX "calls_tenant_id_id_key" ON "calls"("tenant_id", "id");
CREATE INDEX "calls_case_id_created_at_idx" ON "calls"("case_id", "created_at");
CREATE INDEX "calls_status_expires_at_idx" ON "calls"("status", "expires_at");
-- One officer per case at a time.
CREATE UNIQUE INDEX "calls_one_open" ON "calls" ("case_id") WHERE "status" IN ('STARTING', 'ACTIVE');

ALTER TABLE "calls" ADD CONSTRAINT "calls_tenant_id_case_id_fkey" FOREIGN KEY ("tenant_id", "case_id") REFERENCES "cases"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "calls" ADD CONSTRAINT "calls_tenant_id_session_id_fkey" FOREIGN KEY ("tenant_id", "session_id") REFERENCES "sessions"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The same rule as every other table with a tenant_id (see the core migration).
ALTER TABLE "calls" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "calls" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "calls"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform')
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform');
GRANT SELECT, INSERT, UPDATE ON "calls" TO kyc_app;
