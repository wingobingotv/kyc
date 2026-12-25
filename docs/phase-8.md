# Phase 8: The first platform (WingoBingo)

25 December 2026 · DEV-434

## Done

- **Panel access.** A platform's own administrators can review cases inside the platform's back office. The platform signs each request and names the person; this service keeps an account for that person, decides by its role what they may do, and records everything they open or decide under their name.
- **A key for it.** `key:add --review yes` marks the one key that may speak for administrators. A key without it (for example the one that opens sessions) is refused, whatever it signs.
- **What the panel reaches:** the case as a reviewer sees it, notes, files (with a reason), the report, recordings with transcript (with a reason), and the three decisions. Everything else of the administration stays on this service's own pages.
- **WingoBingo is connected** through three of its own services, none of which call each other:

| Service | Key | What it does |
|---|---|---|
| Admin API | with `--review yes` | Requires a verification, moves a deadline, cancels, receives the events, asks again every ten minutes for what it missed, and passes a reviewer's requests on |
| Player API | without | Opens a session for the signed-in player, and refuses a withdrawal while a verification is required and not approved |
| Player site | none | Tells the player after sign-in and on the withdrawal page, and sends them here |

## How a request of the panel is signed

Context `WB-KYC-V1 platform-admin->kyc`. The header `x-wb-admin` is base64url of `{"id":"<administrator's id at the platform>","name":"<name>"}`, and the SHA-256 of that header, as sent, is one more line of the signed text after the body's hash. So the name cannot be swapped without the key. The rest (`x-wb-key-id`, timestamp, nonce, `v1=` signature) is as for every platform request; see `openapi.yaml`.

The account is made at the first request, as a reviewer. It has no address, no password and no authenticator, so nobody can sign in with it here. On the staff page an administrator of this service can give it another role or switch it off; a switched-off account is refused at once.

## Decided by the owner

| Question | Decision |
|---|---|
| Where WingoBingo's cases are reviewed | In its Admin Panel, by named administrators who sign in there with an authenticator code |
| Documents and recordings | Pass through the Admin API to the reviewer's browser and are stored nowhere on the platform |
| Who decides | A person, always. Nothing on the platform approves or rejects by itself |

## Known limits

1. **The platform vouches for the person.** This service cannot check the platform's sign-in or its second factor. The Admin API refuses a reviewer without an authenticator, and only its key has review access; whoever holds that key can act as any panel administrator. Keep it on the Admin API server only, and revoke it (`key:revoke`) if it may have leaked.
2. A panel account starts as a reviewer. After an escalation only a senior reviewer decides, so give that role on the staff page to those who should.
3. Requests for help are shown in the panel but answered here.
4. The invitation e-mail's personal link leads to the platform's sign-in page, as for every platform. Only a signed-in player is handed over, with a grant that lives 60 seconds and works once.
5. The platform keeps the status of a case, its reason and its deadline, and a second trace of what its administrators did. The record that counts is this service's audit log.
6. Not tried on a server: the development machine has no Docker. The signature, the key's flag, the account and its refusal when switched off are covered by `test/panel.test.ts`.

## Database

One migration, `20261227110000_panel_access`: a flag on `tenant_keys` (default off), `admins.external_id` with a unique index per platform, and `email`, `password_hash`, `totp_enc` of `admins` may now be empty. Nothing existing is changed, and the version that runs during the update is not disturbed.

To go back to the previous version, the panel accounts have to go first, because it expects those three columns to be filled:

```bash
docker compose exec postgres psql -U kyc_owner -d kyc -c 'SELECT id, name, external_id FROM admins WHERE external_id IS NOT NULL;'
```

Their entries in the audit log refer to them, so switch them off on the staff page rather than deleting them, and do not go back without a backup. This way back was not tried on a server.

## Before real users

Everything listed for Phases 2 to 6 · the platform's privacy notice names identity verification, the pictures of the face, the recorded call and how long each is kept, in every language the site has · the DPIA covers the platform's part: who may require a verification, who may open documents, and that withdrawals are refused meanwhile · a processing agreement if the platform and this service are run by different companies.
