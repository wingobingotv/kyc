# Phase 4: Recording

24 December 2026 · DEV-422

## Done

- **A call can be recorded:** both voices and, if the platform wants it, the assistant's picture. Our server records, not the browser, so a closed or crashed browser loses nothing that was said before.
- **Nothing before consent.** The page says what is recorded, whether it is written down and for how many days. Only the button **I agree, record and start the call** starts a recording. The consent is saved first, with the exact terms.
- **Refusing is no disadvantage.** The user calls without a recording. Where a platform requires one, the user finishes on the screen.
- **The red sign tells the truth.** It appears when the media server confirms the recording, not when we asked for it. If it does not work, the page says so.
- **A recording is complete only when it was checked:** the file is there, has the size and length the recorder reported, and can be read as MP4. It is encrypted, stored, read back and compared with its SHA-256. Then the plain file is deleted.
- **Failures** start a new recorder. What is missing stays visible as **Parts are missing** or **Failed**, with the reason. No failure changes the case.
- **Transcript** with speaker, time, certainty and open step. Numbers of four digits and more are left out.
- **Player for reviewers:** sound, picture, transcript and events of the case run together. A click on a sentence or an event goes there.
- **Every opening needs a reason,** lasts 30 minutes and is in the audit log.
- **Deleting** after the platform's number of days, with the transcript. Without a decision at most 30 days.
- **Webhooks** `recording.completed` and `recording.failed`.

## How a recording is made

1. The user agrees. The API saves the consent and asks the recorder (LiveKit Egress) to join.
2. The recorder writes one MP4 for the call: the user on the left channel, the assistant on the right. Each showing of the assistant's face is a file of its own, because the face has a room of its own.
3. The worker looks at every recorder every few seconds. One that is lost is replaced.
4. When a file is finished, the worker checks, encrypts and stores it, in pieces of 4 MB.
5. The player gets the pieces it needs. The API decrypts them. The start times of the files bring them together.

## Different from the Phase 0 plan

| Plan | Now | Why |
|---|---|---|
| Egress writes to the object storage | It writes to a folder that only it and the worker have | The storage holds only encrypted files, and Egress cannot encrypt with our keys |
| One picture of the whole call | Sound of the call and picture of the face, together in the player | Cheaper, and the provider of the face stays outside the call |
| Separate files for each voice | One file with a channel for each | Nothing is lost, and there is one file less to check |
| The user's camera in the recording | Not recorded | Owner's decision. The user's video comes with the declaration (Phase 5) |

## Known limits

1. **No real recording has been made.** The development machine has no Docker or media server. Tested there: the API with a scripted recorder and real files, the assistant, the page, and the player's timing with scripted players.
2. **Not verified:** that the recorder starts with the reduced rights in `docker-compose.yml`, how it behaves in long silence, how well picture and sound fit in the player, playing on iPhones, and how many calls one server can record at once.
3. When the user ends the call or the browser dies, the last sentence may be missing from the transcript. The recording has it.
4. Numbers are removed from the transcript, not from the sound.
5. When a recorder is lost there is a gap of some seconds. Where recording is required, a new one may try, then the call ends.
6. If the face's provider never appears, that part fails and the recording has missing parts.
7. A file may have at most about 2.1 GB. A call of 20 minutes stays far below.
8. While recording is on, calls need Redis. If Redis stops, calls stop. The steps on the screen go on.
9. The transcript cannot be corrected or exported.

## Security notes

- Between the recorder and the worker a file is **not encrypted**, normally for less than a minute, in the volume `kyc-recordings`. A file that failed its check stays for a day for the operator. Encrypt the server's disk.
- Recordings hold a voice and spoken personal data. They are encrypted with the platform's own key, and each piece is bound to its place, so pieces cannot be exchanged.
- Files are named with random ids. The recorder's extra description file, which would name the room, is switched off.
- Only the roles that may open evidence can open a recording.
- The recorder gets the media server's key, and no key of the API, database or storage. Redis has a password and no public port.
- nginx is told not to keep answers with pictures or recordings in files of its own.
- Only the reviewers' site may play media from the API's address.

## Database

One migration, `20261224233000_recordings`: five new tables and the column `cases.record_calls`. It changes and deletes nothing that exists, so the previous version can still run with it.

## Before real users

Everything listed for Phases 2 and 3 · a lawyer's approval of the consent text and the days · recording in the DPIA · the crash test of the README on the real server · a test with several recorded calls at once.
