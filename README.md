# WingoBingo KYC

An independent identity check that any platform can use through a signed API. A platform opens a case, the user completes it on their phone, a person decides, and the platform gets a signed message. It shares no database, cookie or code with a platform.

| Folder | What it is |
|---|---|
| `apps/api` | API, background worker and command line |
| `apps/web` | The user's site, `kyc.wingobingo.tv` |
| `apps/admin` | The reviewers' site, `admin.kyc.wingobingo.tv` |
| `apps/agent` | The AI officer for voice and video calls (Python). Optional |
| `apps/platform-simulator` | A pretend platform for tests, and an example of how to call us |
| `packages/ui` | Shared parts of both sites: languages, theme, controls |
| `docs/openapi.yaml` | The API as it is now. A test keeps it true |
| `docs/phase-1.md` | What Phase 1 delivered, what is missing, and why it differs from the plan |
| `docs/phase-2.md` | The same for Phase 2, the voice calls |
| `docs/phase-3.md` | The same for Phase 3, the video calls |
| `docs/phase-4.md` | The same for Phase 4, the recordings |
| `docs/phase-0/` | Research, architecture, threat model and roadmap, as approved |

## Checks

Node 24. No database or other service is needed: the tests run the real migration on an embedded PostgreSQL.

```bash
npm ci
npm run check     # generates the database client, then types, ESLint and tests
npm run build
```

The officer has its own checks, with Python 3.13 and [uv](https://docs.astral.sh/uv/). They need no key and no server:

```bash
cd apps/agent
uv run --group dev pytest && uv run --group dev ruff check . && uv run --group dev mypy
```

## First installation

The server needs Docker with Compose, nginx and certbot. Do the steps in this order.

1. **DNS.** Point `kyc`, `api.kyc` and `admin.kyc` (and `simulator.kyc` for the trial) at the server. If they go through Cloudflare's proxy, read the note at the top of `infra/nginx/kyc.conf` first.

2. **Secrets.** In the repository folder:
   ```bash
   ./infra/new-env.sh
   ```
   It prints `.env written`. Set `SMTP_URL` in `.env` (without it no e-mail is sent). Copy `KYC_MASTER_KEY` to your password manager now: without it, no stored file or name can ever be read again.

3. **Start.**
   ```bash
   docker compose up -d --build
   docker compose ps -a
   ```
   Expected: `setup` is `Exited (0)`, everything else is `healthy` after about a minute. If `setup` has another exit code, stop and read `docker compose logs setup`.

4. **nginx and certificates.**
   ```bash
   sudo cp infra/nginx/kyc.conf /etc/nginx/conf.d/kyc.conf
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot --nginx -d kyc.wingobingo.tv -d api.kyc.wingobingo.tv -d admin.kyc.wingobingo.tv
   curl https://api.kyc.wingobingo.tv/v1/keys
   ```
   Expected: a list with one public key.

## Try the whole flow with the test platform

Do this before real users exist. The test platform has no login of its own, so nginx protects it.

1. **Page and certificate.**
   ```bash
   printf 'kyc:%s\n' "$(openssl passwd -apr1)" | sudo tee /etc/nginx/kyc-simulator.htpasswd > /dev/null
   sudo cp infra/nginx/kyc-simulator.conf /etc/nginx/conf.d/
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot --nginx -d simulator.kyc.wingobingo.tv
   docker compose --profile simulator up -d --build simulator
   ```
2. **Register it as a platform.**
   ```bash
   S=https://simulator.kyc.wingobingo.tv
   docker compose exec api node dist/cli.js tenant:create --slug simulator --name "Test platform" --login-url $S/ --support-url $S/ --return-origin $S
   grep '^SIMULATOR_PRIVATE_KEY=' .env | cut -d= -f2- | openssl base64 -d -A | openssl pkey -pubout \
     | docker compose exec -T api node dist/cli.js key:add --slug simulator --key-id simulator-1
   docker compose exec api node dist/cli.js webhook:add --slug simulator --url $S/webhooks/kyc
   ```
   Expected: `Tenant created.`, `Key added.`, `Webhook added.`
3. **Create a reviewer.** Use your own address:
   ```bash
   docker compose exec api node dist/cli.js admin:create --slug simulator --email you@example.com --name "Your name" --role SENIOR_REVIEWER
   ```
   It shows a password and an `otpauth://` address once. Add the address to an authenticator app.
4. **Go through it.**
   1. Open `https://simulator.kyc.wingobingo.tv` on a phone (user `kyc`). Enter a user id, press **Require verification**. Withdrawal shows `blocked`.
   2. Press **Log in**. The KYC site opens. Finish all steps with a test document. At the end it says that a person will review it.
   3. On a computer, open `https://admin.kyc.wingobingo.tv`, sign in, open the case, press **Open the current files**, then **Approve**.
   4. Reload the test platform. The status is `APPROVED`, withdrawal is `allowed`, and `verification.approved` is in the list of events.
5. **Remove it before real users come:** `docker compose --profile simulator rm -sf simulator`, `docker compose exec api node dist/cli.js key:revoke --key-id simulator-1`, and delete its nginx file.

## Voice calls

Optional, and off until all of this is done. The steps on the screen never depend on a call.

**Before real users:** written permission from every speech and language provider you use. Several forbid real-money gambling in their terms. Until then use calls only for your own tests.

You need a key for Azure Speech (resource type *Speech service*; the region is the short name, such as `westeurope`) and one for a language model: Google Gemini, or any service with OpenAI's interface.

1. **DNS.** Point `rtc.kyc` at the server, without Cloudflare's proxy.

2. **Firewall.** Open `54209/udp` and `54208/tcp` to everyone, also in the hosting provider's own firewall. Sound goes there directly and is encrypted.

3. **Settings.** An `.env` from before Phase 2 has none of these names yet. In the repository folder, first look:
   ```bash
   grep -cE '^(COMPOSE_PROFILES|LIVEKIT_|OFFICER_)' .env
   ```
   If it prints `0`, add them. If not, change the existing lines by hand instead.
   ```bash
   cat >> .env <<EOF
   COMPOSE_PROFILES=calls
   LIVEKIT_PUBLIC_URL=wss://rtc.kyc.wingobingo.tv
   LIVEKIT_NODE_IP=$(curl -4fsS https://api.ipify.org)
   LIVEKIT_API_KEY=kyc
   LIVEKIT_API_SECRET=$(openssl rand -hex 24)
   OFFICER_SPEECH=azure
   AZURE_SPEECH_KEY=
   AZURE_SPEECH_REGION=
   OFFICER_LLM=google
   GOOGLE_API_KEY=
   GOOGLE_MODEL=
   EOF
   ```
   Then open `.env`, check that `LIVEKIT_NODE_IP` is the server's public address, and fill in the empty lines. `GOOGLE_MODEL` is the exact name of a model from Google's list, best a fast one. For another provider see `.env.example`.

4. **nginx and certificate.**
   ```bash
   sudo cp infra/nginx/kyc-rtc.conf /etc/nginx/conf.d/
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot --nginx -d rtc.kyc.wingobingo.tv
   ```

5. **Start.**
   ```bash
   docker compose up -d --build
   docker compose ps
   docker compose logs officer | grep -i registered
   ```
   Expected: `rtc` and `officer` are `healthy`, and one line says `registered worker`. If the officer restarts again and again, `docker compose logs officer` names the setting that is missing.

6. **Listen to the language model first,** without a call. A native speaker should read the answers:
   ```bash
   docker compose exec officer python -m kyc_officer.trial fa
   ```
   It must promise no result, read out no instructions and ask for no number.

7. **Allow calls for one platform.**
   ```bash
   docker compose exec api node dist/cli.js tenant:calls --slug simulator --modes guided,voice
   ```
   Expected: `Call settings saved.` and the settings.

8. **Try it.** On the test platform enter a *new* user id, choose the call `voice`, press **Require verification**, then **Log in**. After the privacy step the page shows **Talk to the AI assistant**. Start the call and check: it says that it is an AI; you can interrupt it; when you finish a step it speaks about the next one; after **End call** the same step is still there, and a second call continues with it.

| What happens | Where to look |
|---|---|
| No button | Was the case made with `voice`? Did step 7 say `Call settings saved.`? Is the privacy step finished? |
| "A call is not possible right now" at once | `docker compose logs api` and `docker compose ps rtc` |
| The same after 15 seconds | `docker compose logs officer` |
| Connected, but no sound | The firewall (step 2) or `LIVEKIT_NODE_IP` |

**Off again:** `tenant:calls --slug … --modes guided` for one platform, at once. For everything: empty `LIVEKIT_PUBLIC_URL` and `COMPOSE_PROFILES`, then `docker compose --profile calls rm -sf rtc officer && docker compose up -d`.

**Voices** are in `apps/agent/kyc_officer/voices.toml`, one for each language and provider.

## Video calls

The officer gets a face. Voice calls must work first. The face comes from LiveAvatar, which receives the officer's voice and nothing of the user.

**Before real users:** written permission from LiveAvatar that describes the real use. Its terms forbid promoting gambling and do not say whether an identity check for a gambling platform is allowed.

1. **An account of its own.** Make a new LiveAvatar account for KYC. Do not use the key of the live presenter: that service regularly ends every session on its account which it did not start, so it would end these calls too. Copy the API key and the id of an avatar whose gender fits the voice in `voices.toml`.

2. **Settings.** Look first:
   ```bash
   grep -cE '^(OFFICER_FACE|LIVEAVATAR_)' .env
   ```
   If it prints `0`, add them, then fill in the two empty lines. If not, change the existing lines.
   ```bash
   cat >> .env <<EOF
   OFFICER_FACE=liveavatar
   LIVEAVATAR_API_KEY=
   LIVEAVATAR_AVATAR_ID=
   LIVEAVATAR_SANDBOX=
   EOF
   ```

3. **Start.**
   ```bash
   docker compose up -d --build
   docker compose ps
   ```
   Expected: everything is `healthy`. If the officer restarts again and again, `docker compose logs officer` names the setting that is missing.

4. **Allow it for one platform.**
   ```bash
   docker compose exec api node dist/cli.js tenant:calls --slug simulator --modes guided,voice,video,hybrid
   ```
   Expected: `Call settings saved.`, the settings, and no line that begins with `No video yet`.

5. **Try it.** On the test platform enter a *new* user id, choose the call `hybrid`, press **Require verification**, then **Log in**. Start the call after the privacy step.
   1. The assistant speaks at once. Press **Show the assistant**. After a few seconds, at a pause, the face appears and goes on speaking.
   2. Interrupt it, and listen whether lips and words fit together in Persian.
   3. Press **Voice only**. The voice goes on, and the open step is the same.
   4. Show it again and open a photo step. The assistant becomes a small picture, and your camera has the space.
   5. End the call. In LiveAvatar's dashboard no session of this account may still be running.

| What happens | Where to look |
|---|---|
| "The assistant's picture is not available right now" | `docker compose logs officer | grep -i face` |
| The same every time, after 15 seconds | LiveAvatar must reach `wss://rtc.kyc.wingobingo.tv` and the two sound ports from outside |
| No button **Show the assistant** | Was the case made with `video` or `hybrid`? Did step 4 say `No video yet`? |

**Settings of a platform,** all with `tenant:calls --slug …`. Without an option it only shows them.

| Option | Meaning | At first |
|---|---|---|
| `--modes` | `guided` always; `voice`; `video`: with a face from the start; `hybrid`: the user switches | `guided` |
| `--hybrid-starts voice\|video` | How a hybrid call begins | `voice` |
| `--fallback yes\|no` | `no` ends the call when the face fails. The steps on the screen always go on | `yes` |
| `--weak-network-seconds` | How long the connection may be weak before the face goes (3 to 60) | 8 |
| `--call-minutes` | Longest call (1 to 20) | 20 |
| `--video-minutes` | Of that, longest time with a face (1 to 20). This limits the cost | 10 |

**Off again:** `--modes guided,voice` for one platform, at once. For everything: empty `OFFICER_FACE` in `.env`, then `docker compose up -d`.

## Recording calls

Optional. Voice calls must work first. A call is recorded only when the platform wants it **and** this user has agreed for this call.

**Before real users:** a lawyer's approval of the consent text and of the number of days. Docker Compose must be 2.20 or newer (`docker compose version`). The recorder needs at least 4 CPUs and 4 GB of memory of its own (LiveKit's figure). On a smaller server it may refuse to record, or disturb the calls.

1. **Settings.** Look first:
   ```bash
   grep -E '^(COMPOSE_PROFILES|CALL_RECORDING)=' .env; nproc; free -g | head -2
   ```
   In `.env`, change the line `COMPOSE_PROFILES=calls` to the first line below, and change or add the second. Both are needed: with only one of them recordings fail, or the media server does not start.
   ```
   COMPOSE_PROFILES=calls,recording
   CALL_RECORDING=on
   ```

2. **Start.** This restarts the media server, so running calls end.
   ```bash
   docker compose up -d --build
   docker compose ps -a
   ```
   Expected: `redis` and `egress` are `healthy`, `recordings-folder` is `Exited (0)`, and `rtc` is `healthy` again. The image of the recorder is large (1.3 GB), so the first start takes a while. If `egress` is not healthy, read `docker compose logs egress`.

3. **Switch it on for one platform.**
   ```bash
   docker compose exec api node dist/cli.js tenant:recording --slug simulator --mode video --transcript yes
   ```
   Expected: `Recording settings saved.`, the settings, and no line that begins with `Nothing is recorded yet`.

4. **Record a call.** On the test platform enter a *new* user id and choose the call `hybrid` (or `voice`, without LiveAvatar).
   1. Start the call. The page asks first. Press **I agree, record and start the call**. After some seconds a red sign says **Recording**.
   2. Talk for a minute, show the assistant for a while, and finish one step.
   3. Kill the browser instead of ending the call. This is the test that matters.
   4. After a few minutes open the case on the reviewers' site, section **Recorded calls**. The status is **Complete and verified**. Press **Open**, then **Play**.
   5. Check: both voices are there; the picture appears at the right time and its lips fit; the marked sentence is the one you hear; a click on a sentence goes there.
   6. Make a second call with **Start without a recording**. No new entry may appear.
   7. Look whether an unencrypted file was left. Expected: `total 0`.
      ```bash
      docker compose exec worker ls -l /recordings
      ```

| What happens | Where to look |
|---|---|
| The page does not ask about recording | Step 3, and `CALL_RECORDING` in `.env` |
| "The recording is not working right now" | `docker compose logs egress`: often too few CPUs. `docker compose logs worker \| grep recorder` |
| **Failed** or **Parts are missing** | The case's timeline names the reason |
| The recording stays at **Being saved** | `docker compose logs worker \| grep 'recording not saved'`. It is tried again for some hours |

**Settings of a platform,** all with `tenant:recording --slug …`. Without an option it only shows them. A change counts from the next call.

| Option | Meaning | At first |
|---|---|---|
| `--mode off\|audio\|video` | Nothing; both voices; also the assistant's picture | `off` |
| `--required yes\|no` | `yes`: without a recording there is no call. The steps on the screen always work | `no` |
| `--transcript yes\|no` | Also write down what is said | `no` |
| `--quality standard\|low` | Picture 1280×720, or 640×360 | `standard` |
| `--retention-days` | Days after the end of the case (1 to 3650). Without a decision at most 30 | 90 |

A platform can leave out a single case with `record_calls: false`.

**Off again:** `tenant:recording --slug … --mode off` for one platform, at once. For everything: `COMPOSE_PROFILES=calls` and an empty `CALL_RECORDING` in `.env`. First wait until no case says **Being saved**, then:
```bash
docker compose --profile recording rm -sf egress redis recordings-folder && docker compose up -d
```

## Connecting a real platform

The platform makes an Ed25519 key pair and keeps the private half. We register the public half with `tenant:create`, `key:add` and `webhook:add` as above. `apps/platform-simulator/src/platform.ts` shows signing, checking our webhooks and comparing the state after an outage.

## Operation

- **Update:** `git pull && docker compose up -d --build`. Migrations run first; the API starts only if they succeed. If they fail, the running version is already stopped, so read `docker compose logs setup` at once.
- **Backup:** `./infra/backup.sh /path/to/folder`, daily by cron, and copy the folder to another machine. It holds everything except `KYC_MASTER_KEY`, which belongs somewhere else, and recordings of the last minutes that are not stored yet.
- **Restore** into an empty installation with the same `.env`:
  ```bash
  docker compose up -d --wait postgres objects
  docker compose run --rm setup
  docker compose exec -T postgres pg_restore -U kyc_owner -d kyc --clean --if-exists < kyc-….dump
  gunzip -c kyc-…-objects.tar.gz | docker compose exec -T objects tar -C /data -xf -
  docker compose restart objects && docker compose up -d
  ```
  Try this once on a spare machine. A backup nobody has restored is only a hope.
- **Never** `docker compose down -v`: it deletes the database and all files.
- **Logs:** `docker compose logs -f api worker officer`. They hold request numbers and routes, never names, addresses or tokens.
- **Webhooks that failed:** the reviewers' site, page *Webhooks*, button *Send again*.
