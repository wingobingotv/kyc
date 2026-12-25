-- A platform's own administrators review in the platform's panel (DEV-434). The platform signs each of their requests
-- and names the person; this service keeps an account for that person, so that everything they open or decide is
-- recorded under a name, as for a reviewer who signs in here.
-- Everything here is optional or has a default, so the version that is still running during an update is not disturbed.

-- Only a key that was registered for it may speak for an administrator. A key for opening sessions cannot.
ALTER TABLE "tenant_keys" ADD COLUMN IF NOT EXISTS "review_access" BOOLEAN NOT NULL DEFAULT false;

-- The administrator's id at the platform. Such an account has no address, no password and no authenticator:
-- nobody can sign in with it here, and it acts only through the platform's signed requests.
ALTER TABLE "admins" ADD COLUMN IF NOT EXISTS "external_id" TEXT;
ALTER TABLE "admins" ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE "admins" ALTER COLUMN "password_hash" DROP NOT NULL;
ALTER TABLE "admins" ALTER COLUMN "totp_enc" DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "admins_tenant_id_external_id_key" ON "admins"("tenant_id", "external_id");
