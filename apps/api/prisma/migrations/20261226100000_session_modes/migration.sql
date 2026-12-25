-- Which kind of session a call is: typed, by voice, or with the officer's face. Each is a session of its own.
-- The default stays, so that the version before this one still runs while this one is put in place.
ALTER TABLE "calls" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'voice';
ALTER TABLE "calls" ADD CONSTRAINT "calls_mode" CHECK ("mode" IN ('chat', 'voice', 'video'));

-- Calls so far were by voice, and some of them showed the face. "calls" shows its rows only in this scope.
SELECT set_config('app.scope', 'platform', false);
UPDATE "calls" SET "mode" = 'video' WHERE "face_number" > 0;
SELECT set_config('app.scope', '', false);
