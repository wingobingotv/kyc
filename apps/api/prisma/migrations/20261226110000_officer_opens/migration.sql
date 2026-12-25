-- What the officer has opened on the user's screen in this session: the step whose interface is shown.
-- The document and the country are what the user told the officer. The page shows them for the user to confirm; they decide nothing.
-- All three are empty by default, so the version before this one still runs while this one is put in place.
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "panel_step_id" UUID;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "panel_document" TEXT;
ALTER TABLE "calls" ADD COLUMN IF NOT EXISTS "panel_country" TEXT;
