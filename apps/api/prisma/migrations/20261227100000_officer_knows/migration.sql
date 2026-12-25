-- The officer conducts with what it knows (DEV-432). Everything here is optional or has a default, so the version
-- that is still running during an update is not disturbed.

-- What the officer put into the details form from the conversation, encrypted. It is only filled in; the user confirms it.
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "panel_details_enc" BYTEA;
-- What our own engine saw in the live camera picture a moment ago. A code, never a picture.
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "sight" TEXT;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "sight_at" TIMESTAMPTZ(3);

-- What the officer may do in a session. A platform can take each of them away.
ALTER TABLE "call_settings" ADD COLUMN IF NOT EXISTS "officer_knows_details" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "call_settings" ADD COLUMN IF NOT EXISTS "camera_guidance" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "call_settings" ADD COLUMN IF NOT EXISTS "free_order" BOOLEAN NOT NULL DEFAULT true;
