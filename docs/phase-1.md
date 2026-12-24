# Phase 1: core platform

24 December 2026 · DEV-418

## Done

- **Platforms:** separate data for each platform, enforced by the database itself (row-level security) and by keys that include the tenant. Each platform signs its requests; replayed, late or altered requests are refused.
- **Cases:** one state machine decides which status may follow which. Only a signed-in reviewer can approve or reject.
- **User's site:** Persian, Arabic, English and French, dark and light, phone and computer. Consent, camera check, document, photos, details, face photo. A user can stop and continue later, ask for help, or decline the face check.
- **Reviewers' site:** the list, the case with all details side by side, decisions, repeat requests, deadlines, notes, help requests, audit log and webhook deliveries. Password plus authenticator code.
- **Files:** encrypted before they are stored. A reviewer opens them with a reason, once per link, and it is recorded.
- **Messages:** signed webhooks with retries for about three days, and e-mails in four languages.
- **Test platform**, deployment files, backup script and an API description that a test keeps true.

## Different from the Phase 0 plan

| Plan | Now | Why |
|---|---|---|
| Browser uploads to storage with a signed URL | Through the API | The file is checked and encrypted before anything is stored |
| Reviewers get a signed storage URL | A link to our API: one view, 60 s, only for that reviewer | A storage URL could be passed on, and the stored file is encrypted |
| RabbitMQ and Redis | PostgreSQL queues; request limits per process | Nothing in this phase needs them. Redis comes with recording (Phase 4), RabbitMQ with engines (Phase 5) |
| Grant in the address | In the part after `#` | Browsers send that part to no server, so it is in no log |
| Cookie `SameSite=Lax`, CSRF token | `SameSite=Strict`, exact Origin and a custom header | Stricter, with nothing to store |
| Three languages | Four | French is used by the other WingoBingo products |
| `/me/consents`, `uploads`, `complete` | One address per step, see `openapi.yaml` | One request does the work |

`POST /verification-sessions/{id}/resume` is not built. A user who comes back signs in on the platform and gets a new session for the same case, with all finished steps kept. Resuming a dropped call belongs to Phase 2.

## Known limits

1. **Nothing checks documents or faces automatically.** Every result says `NOT_CONFIGURED`, and a reviewer compares by eye. No score is invented.
2. The limits for dark, bright and blurred photos are starting values. They have not been measured with real phones and documents.
3. The Docker images have not been built yet: the development machine has no Docker. Their build steps were run by hand there, on macOS.
4. No real phone camera has been tried yet.
5. Privacy and consent texts need a lawyer. The retention periods (documents 5 years, face photos 90 days after a decision, 30 days for unfinished cases) are proposals.
6. A platform cannot yet have its own colours or logo; its name is shown.
7. Administrators and platforms are created on the command line. There is no page for lost passwords or authenticators.
8. Request limits count per API container. With more than one container, each counts for itself.
9. An update stops the old version before the new one is ready, so there is a short interruption.

## Security notes

- The API trusts `X-Real-IP`. Its port is bound to localhost and must stay so.
- `KYC_MASTER_KEY` can decrypt everything, and nothing can be read without it. It is in the environment of the API and worker. A key service (KMS) is the next step up.
- The database and the file storage are on a network without internet access; the two sites cannot reach them.
- The administrators' site should be limited to known addresses in nginx. The line is prepared.
- The audit log is a chain in which each entry contains the fingerprint of the one before. The service's role cannot change or delete entries. The database owner could, so the latest fingerprint should be stored elsewhere regularly. That is not built yet.

## Before real users

Deploy and go through the trial in the README · real phones, including an old Android and an iPhone · lawyer's approval of the texts · DPIA and retention periods · restore a backup once · an outside security test (Phase 7).
