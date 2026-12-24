-- What a platform allows in calls. One row for each tenant.
CREATE TABLE "call_settings" (
    "tenant_id" UUID NOT NULL,
    "modes" TEXT[] NOT NULL DEFAULT ARRAY['guided']::TEXT[],
    "hybrid_starts_with_video" BOOLEAN NOT NULL DEFAULT false,
    "fallback_to_voice" BOOLEAN NOT NULL DEFAULT true,
    "weak_network_seconds" INTEGER NOT NULL DEFAULT 8,
    "call_minutes" INTEGER NOT NULL DEFAULT 20,
    "video_minutes" INTEGER NOT NULL DEFAULT 10,

    CONSTRAINT "call_settings_pkey" PRIMARY KEY ("tenant_id"),
    CONSTRAINT "call_settings_limits" CHECK ("weak_network_seconds" BETWEEN 3 AND 60 AND "call_minutes" BETWEEN 1 AND 20 AND "video_minutes" BETWEEN 1 AND 20)
);
ALTER TABLE "call_settings" ADD CONSTRAINT "call_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Every existing tenant keeps what it had. "tenants" shows its rows only in this scope.
SELECT set_config('app.scope', 'platform', false);
INSERT INTO "call_settings" ("tenant_id", "modes") SELECT "id", "call_modes" FROM "tenants";
SELECT set_config('app.scope', '', false);
-- "tenants"."call_modes" is no longer read. It stays for now, so that the version before this one still runs.

ALTER TABLE "call_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "call_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "call_settings"
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid OR current_setting('app.scope', true) = 'platform')
  WITH CHECK (current_setting('app.scope', true) = 'platform');
GRANT SELECT, INSERT, UPDATE ON "call_settings" TO kyc_app;

-- The officer's face during a call: how often it was shown, since when, and for how long before that.
ALTER TABLE "calls" ADD COLUMN "face_number" INTEGER NOT NULL DEFAULT 0,
                    ADD COLUMN "face_since" TIMESTAMPTZ(3),
                    ADD COLUMN "face_seconds" INTEGER NOT NULL DEFAULT 0;
