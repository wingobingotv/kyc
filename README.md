# WingoBingo KYC

An independent identity check that any platform can use through a signed API. A platform opens a case, the user completes it on their phone, a person decides, and the platform gets a signed message. It shares no database, cookie or code with a platform.

| Folder | What it is |
|---|---|
| `apps/api` | API, background worker and command line |
| `apps/web` | The user's site, `kyc.wingobingo.tv` |
| `apps/admin` | The reviewers' site, `admin.kyc.wingobingo.tv` |
| `apps/engine` | Reads documents, compares faces and listens to declarations, on our own server (Python). Optional |
| `apps/agent` | The AI officer for voice and video calls (Python). Optional |
| `apps/platform-simulator` | A pretend platform for tests, and an example of how to call us |
| `packages/ui` | Shared parts of both sites: languages, theme, controls |
| `docs/openapi.yaml` | The API as it is now. A test keeps it true |
| `docs/phase-1.md` | What Phase 1 delivered, what is missing, and why it differs from the plan |
| `docs/phase-2.md` | The same for Phase 2, the voice calls |
| `docs/phase-3.md` | The same for Phase 3, the video calls |
| `docs/phase-4.md` | The same for Phase 4, the recordings |
| `docs/phase-5.md` | The same for Phase 5, documents, faces and declarations |
| `docs/phase-6.md` | The same for Phase 6, rules, reports, services, costs and staff |
| `docs/phase-8.md` | The same for Phase 8, the first platform and reviewing in its own back office |
| `docs/phase-0/` | Research, architecture, threat model and roadmap, as approved |

## Checks

Node 24. No database or other service is needed: the tests run the real migration on an embedded PostgreSQL.

```bash
npm ci
npm run check     # generates the database client, then types, ESLint and tests
npm run build
```

The officer and the engine have their own checks, with Python 3.13 and [uv](https://docs.astral.sh/uv/). They need no key and no server. Run them in `apps/agent` and in `apps/engine`:

```bash
uv run --group dev pytest && uv run --group dev ruff check . && uv run --group dev mypy
```

The engine's tests with the real models need them in a folder (3.4 GB): `uv run python -m kyc_engine.models DIR`, then `ENGINE_MODELS=DIR uv run --group dev pytest`. Without it those tests are skipped.

## First installation

The server needs Docker with Compose, nginx and certbot, for the engine 4 processors, 6 GB of free memory and 15 GB of free disk, and for the language model another 8 GB of memory and about 25 GB of disk. Do the steps in this order.

1. **DNS.** Point `kyc`, `api.kyc` and `admin.kyc` (and `simulator.kyc` for the trial) at the server. If they go through Cloudflare's proxy, read the note at the top of `infra/nginx/kyc.conf` first.

2. **Secrets.** In the repository folder:
   ```bash
   ./infra/new-env.sh
   ```
   It prints `.env written`. Set `BREVO_API_KEY` in `.env` (without it no e-mail is sent; see [E-mail](#e-mail)). Copy `KYC_MASTER_KEY` to your password manager now: without it, no stored file or name can ever be read again.

3. **Start.**
   ```bash
   docker compose up -d --build
   docker compose ps -a
   ```
   Expected: `setup` is `Exited (0)`, everything else is `healthy` after about a minute, except the language model: `writer` is `starting` until its model is downloaded and loaded, and `writer-model` has no health check and stays `Up`. The first build fetches 3.4 GB of models, so it takes a while. If `setup` has another exit code, stop and read `docker compose logs setup`.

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

## Checking documents, faces and declarations

The engine reads the document, checks the movements, compares the faces and compares the spoken declaration with its text. It only prepares: **a person decides every case**. Without it everything still works, and people check all of it themselves.

A new `.env` has it switched on already; then go to step 3.

1. **Look first.** An `.env` from before Phase 5 does not have it.
   ```bash
   grep -E '^(COMPOSE_PROFILES|ENGINE_TOKEN)=' .env | cut -c1-40; nproc; free -g | head -2; df -h /var/lib/docker
   ```
   The engine needs 4 processors, 6 GB of free memory and 15 GB of free disk. With less, stop here.

2. **Settings.** If no line `ENGINE_TOKEN=` was printed:
   ```bash
   echo "ENGINE_TOKEN=$(openssl rand -hex 24)" >> .env
   ```
   Then open `.env` and add `engine` to `COMPOSE_PROFILES`, for example `COMPOSE_PROFILES=engine,calls,recording`. If there is no such line, add `COMPOSE_PROFILES=engine`. Both are needed: with the token alone, every check fails first and then goes to a person.

3. **Start.**
   ```bash
   docker compose up -d --build
   docker compose ps engine
   ```
   Expected: `engine` is `healthy` within two minutes. If the build says `is not the file that was tested`, a model was changed where it is published: stop and report it. If it is not healthy, read `docker compose logs engine`.

4. **An account for the settings.** Only a platform administrator can change them:
   ```bash
   docker compose exec api node dist/cli.js admin:create --slug simulator --email admin@example.com --name "Your name" --role TENANT_ADMIN
   ```
   On the reviewers' site it sees **Settings**, with the page **Declaration and speech**. There: whether the declaration is required, for the platform and for each workflow; the longest recording; the sentence in four languages; who turns speech into text. For a single case, a senior reviewer or an administrator uses **Require the declaration** or **Drop the declaration** in the case.

5. **Try it,** with your own document, on a phone. On the test platform enter a *new* user id, press **Require verification**, then **Log in**.
   1. Photograph the document. The photo is taken by itself when the picture is good. Under **Check your details** the fields are filled in. Compare them.
   2. Do the three movements. Then once do the wrong one: the page must say that it was not seen.
   3. Take the photo of your face.
   4. Read the sentence aloud. Then try once with a wrong code: the page must ask for a new one.
   5. In a second case, take a photo of another person's document, or let another person do the face steps. It must arrive at the reviewer with a warning.
   6. In a third case press **I cannot or do not want to do this**. The case must go on and reach a reviewer.
   7. As a reviewer, open the cases. **Automatic checks** shows each result with its number, and **Declaration on video** shows the sentence beside what was heard. Play the video under **Files**.
   8. Stop the engine with `docker compose stop engine` and do one more case. It must reach the reviewer, and nobody may be rejected. Then `docker compose start engine`.

| What happens | Where to look |
|---|---|
| **Not checked automatically** at every step | `ENGINE_TOKEN` in `.env`, then `docker compose up -d` |
| **Our check failed technically** | `docker compose ps engine` and `docker compose logs engine` |
| `engine` restarts | Often too little memory: `docker inspect kyc-engine-1 --format '{{.State.OOMKilled}}'` |
| The declaration is checked for longer than a minute | Too few processors. Measured on a desktop: about half the length of the speech, plus some seconds for the picture |

**Off again:** empty `ENGINE_TOKEN`, take `engine` out of `COMPOSE_PROFILES`, then `docker compose --profile engine rm -sf engine && docker compose up -d`.

### Who listens to the declaration

At first our own server does, and no outside company hears the name or the code. A platform administrator can choose ElevenLabs instead. Before that:

1. Have the written permission for exactly this use. Check in the contract how long speech is kept, where it is processed, and whether the law of the users' countries allows it.
2. Set `ELEVEN_API_KEY` in `.env`, then `docker compose up -d`.
3. Under **Settings**, **Declaration and speech**, choose ElevenLabs, and write down where the permission is filed. Without that it cannot be saved.

**Ask ElevenLabs to keep nothing** works only with an enterprise contract. Without one ElevenLabs refuses, and people check the declarations. Users are told before they agree. For someone who saw the earlier text, our own server keeps listening.

### Error rates

Measure them on your own data before real users come, and again whenever the engine changes. Use only pictures of people who agreed in writing to this test, and delete them afterwards.

```
pictures/people/NAME/*.jpg   two or more of each person, one of them the document
pictures/real/*.jpg          taken live
pictures/fake/*.jpg          photographed prints, screens and masks
```
```bash
docker run --rm --network none -v "$PWD/pictures:/pictures:ro" kyc-engine python -m kyc_engine.measure /pictures
```
It prints how often strangers were taken for one person, how often one person was taken for two, how many cases go to a reviewer, and how many fakes gave no warning, each with the highest rate that would still fit so few pictures. The limits are in `apps/engine/kyc_engine/people.py`. Whoever changes one also changes `THRESHOLDS`: every result carries that name.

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
   docker compose exec api node dist/cli.js tenant:calls --slug simulator --modes guided,chat,voice
   ```
   Expected: `Call settings saved.` and the settings.

8. **Try it.** On the test platform enter a *new* user id, choose the assistant `voice`, press **Require verification**, then **Log in**. On the privacy screen press **I agree, start the voice call**: the browser asks for the microphone and the call starts by itself. Check: it says that it is an AI; you can interrupt it; when you finish a step it speaks about the next one; after **End call** the same step is still there, and a second call continues with it.

| What happens | Where to look |
|---|---|
| No assistant | Was the case made with `chat` or `voice`? Did step 7 say `Call settings saved.`? Is the privacy step finished? |
| "A call is not possible right now" at once | `docker compose logs api` and `docker compose ps rtc` |
| The same after 15 seconds | `docker compose logs officer` |
| Connected, but no sound | The firewall (step 2) or `LIVEKIT_NODE_IP` |

**Off again:** `tenant:calls --slug … --modes guided` for one platform, at once. For everything: empty `LIVEKIT_PUBLIC_URL`, take `calls` out of `COMPOSE_PROFILES`, then `docker compose --profile calls rm -sf rtc officer && docker compose up -d`.

**Voices** are in `apps/agent/kyc_officer/voices.toml`, one for each language and provider. A platform can choose others under **AI assistants**.

**The same settings on a page:** a platform administrator finds kinds of calls, their limits and recording under **Settings**, **Calls and recording**. The commands in this file and the page change the same values.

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
   docker compose exec api node dist/cli.js tenant:calls --slug simulator --modes guided,chat,voice,video,hybrid
   ```
   Expected: `Call settings saved.`, the settings, and no line that begins with `No video yet`.

5. **Try it.** On the test platform enter a *new* user id, choose the assistant `video`, press **Require verification**, then **Log in**. On the privacy screen press **I agree, start the video call**. The browser asks for the microphone and for the camera.
   1. The video call starts by itself. The assistant's first word comes with its face, and your own camera is the small picture in the corner. Only you see it.
   2. Interrupt it, and listen whether lips and words fit together in Persian.
   3. Press **Voice call** at the top. A voice call takes its place, with the time, the microphone and the end, and the open step is the same. Press **Chat** and write a question.
   4. Press **Video call** again and open a photo step. The assistant becomes a small picture, and the step has the camera.
   5. End the call. In LiveAvatar's dashboard no session of this account may still be running.

| What happens | Where to look |
|---|---|
| "The assistant's picture is not available right now" | `docker compose logs officer | grep "no face"` gives LiveAvatar's reason. The account also needs credits |
| The same every time, after 15 seconds | LiveAvatar must reach `wss://rtc.kyc.wingobingo.tv` and the two sound ports from outside |
| No **Video call** at the top | Does the platform allow `video` or `hybrid`? Did step 4 say `No video yet`? |

**Settings of a platform,** all with `tenant:calls --slug …`. Without an option it only shows them.

| Option | Meaning | At first |
|---|---|---|
| `--modes` | `guided` always; `chat`, `voice`, `video`: what a case may start with by itself, and what the user may change to; `hybrid`: voice and video, starting as the next option says | `guided` |
| `--hybrid-starts voice\|video` | How a hybrid call begins | `voice` |
| `--fallback yes\|no` | `no` ends the call when the face fails. The steps on the screen always go on | `yes` |
| `--weak-network-seconds` | How long the connection may be weak before the face goes (3 to 60) | 8 |
| `--call-minutes` | Longest call (1 to 20) | 20 |
| `--video-minutes` | Of that, longest time with a face (1 to 20). This limits the cost | 10 |
| `--officer-details yes\|no` | The assistant is given the details read from the document and fills in the form with what the user says. The outside language and speech services process them then | `yes` |
| `--camera-guidance yes\|no` | Our own engine looks at the live camera picture and tells the assistant what to improve. Nothing is stored or sent outside | `yes` |
| `--free-order yes\|no` | The assistant may open a later step first when everything it builds on is done | `yes` |

**Off again:** `--modes guided,chat,voice` for one platform, at once. For everything: empty `OFFICER_FACE` in `.env`, then `docker compose up -d`.

## Recording calls

Optional. Voice calls must work first. A call is recorded only when the platform wants it **and** this user has agreed for this call.

**Before real users:** a lawyer's approval of the consent text and of the number of days. Docker Compose must be 2.20 or newer (`docker compose version`). The recorder needs at least 4 CPUs and 4 GB of memory of its own (LiveKit's figure). On a smaller server it may refuse to record, or disturb the calls.

1. **Settings.** Look first:
   ```bash
   grep -E '^(COMPOSE_PROFILES|CALL_RECORDING)=' .env; nproc; free -g | head -2
   ```
   In `.env`, add `recording` to `COMPOSE_PROFILES` as in the first line below, and change or add the second. Both are needed: with only one of them recordings fail, or the media server does not start.
   ```
   COMPOSE_PROFILES=engine,calls,recording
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

4. **Record a call.** On the test platform enter a *new* user id and choose the assistant `video` (or `voice`, without LiveAvatar).
   1. On the privacy screen press the button that starts the call. The page asks about the recording first. Press **I agree, record and start the call**. After some seconds a red sign says **Recording**.
   2. Talk for a minute and finish one step.
   3. Kill the browser instead of ending the call. This is the test that matters.
   4. After a few minutes open the case on the reviewers' site, section **Recorded calls**. The status is **Complete and verified**. Press **Open**, then **Play**.
   5. Check: both voices are there; the picture appears at the right time and its lips fit; the marked sentence is the one you hear; a click on a sentence goes there.
   6. Log in again, press **Video call** (or **Voice call**) and then **Start without a recording**. No new entry may appear.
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

**Off again:** `tenant:recording --slug … --mode off` for one platform, at once. For everything: take `recording` out of `COMPOSE_PROFILES` and empty `CALL_RECORDING` in `.env`. First wait until no case says **Being saved**, then:
```bash
docker compose --profile recording rm -sf egress redis recordings-folder && docker compose up -d
```

## Administration

On the reviewers' site. What a person sees depends on the role:

| Page | What for | Who |
|---|---|---|
| **Overview**, **Cases** | Numbers, filters, taking, assigning and escalating a case, the report | All roles. Personal data only for reviewers and compliance |
| **Signals** | What rules did, and what waits for a person | Senior reviewer, administrator |
| **Rules** | When a signal asks for a verification or a look by a person | Senior reviewer reads and tries, administrator changes |
| **AI assistants** | Name, voice, face, languages and procedures of each | Administrator |
| **Costs** | Use, prices, budget | Administrator. The costs of one case also for a senior reviewer |
| **Staff** | Who may sign in, and as what | Administrator |
| **Audit log** | Who did what, and whether the log was changed | Senior reviewer, compliance |
| **Settings** | Declaration and speech, calls and recording, services, reports | Administrator |

**Keys stay in `.env`.** The pages show only whether a service is set up and answers. After a new key: `docker compose up -d`, then **Test** under **Settings**, **Services**. Everything else on these pages counts without a restart: for calls from the next call on.

**Costs** are our own count, multiplied by the prices that you enter from your contracts. Without a price the page says **Price missing**, never zero. At 80% and 100% of the monthly budget the administrators get an e-mail (needs `BREVO_API_KEY`). Calls are never stopped.

**Rules.** The platform sends what has happened to `POST /v1/risk-events` (see `docs/openapi.yaml`). A new rule should first be on **Only watch**. No rule can reject anyone, and nobody gets a second open case.

## E-mail

Invitations, reminders, results and budget warnings go through Brevo's HTTP API, as in the Admin API. Only the `worker` has the key. In `.env`:

```
BREVO_API_KEY=
BREVO_FROM_EMAIL=noreply@wingobingo.tv
BREVO_FROM_NAME=WingoBingo KYC
BREVO_REPLY_TO=
```

1. **Key.** The Admin API's key works. A key of its own is better: it can be withdrawn without stopping the other services.
2. **Server address.** Brevo can refuse calls from addresses it does not know. If this server is not the Admin API's server, add its public address in Brevo under **Settings**, **Security**, **Authorized IPs**.
3. **Sender.** The address or its domain must be allowed in Brevo.
4. `docker compose up -d`, then **Settings**, **Services**, **Email**, **Test**. "The key was refused" means the key or the server address. The test sends nothing, so also create a case with your own address and see that the invitation arrives.

An e-mail that fails is tried again five times within about nine hours. No page shows the reason yet; this does:

```bash
docker compose exec postgres psql -U kyc_owner -d kyc -c "SELECT kind, status, attempts, last_error, sent_at FROM notifications ORDER BY next_attempt_at DESC LIMIT 10"
```

`BREVO_401` is the key or the server address, `BREVO_400` usually the sender or the recipient, `MAIL_NOT_CONFIGURED` a missing key.

**Brevo changes the links in e-mails** to count clicks, and offers no setting against it in the API (from Brevo's community forum; look at the first real e-mail). Our link opens no session and names nobody, so whoever sees it cannot open a case. Brevo does learn who got a verification e-mail and clicked: name it in the DPIA.

## Reports

Every case that reaches a reviewer has a report. The findings need no language model: they are made from what is stored, and each leads to its evidence. The platform gets the webhook `report.generated` with a `report_id`, without content.

A language model can add up to twelve sentences. Sentences without evidence, about feelings, honesty or the decision, or with long numbers are dropped, and the report says how many.

**The language model on this server** starts with `docker compose up -d --build`, like everything else. It may read transcripts, and it cannot reach the internet, the database or the files. Only the `worker` reaches it.

| Service | What it does |
|---|---|
| `writer-model` | Downloads the model once (5.2 GB), checks it and keeps it in the volume `kyc-writer-models`. An interrupted download goes on where it stopped |
| `writer` | Waits for the file, looks for a graphics card and for free memory, then starts llama.cpp. After 15 minutes without work it gives its memory back |

- **It needs** about 8 GB of free memory (or a graphics card with 7 GB free), 11 GB of free disk for the model, and the space for its image, which is several GB because it holds the software for graphics cards. With too little memory or disk it waits and says so in its log. Nothing else waits for it.
- **While it is not ready,** cases and reports go on. A report shows "Being written…" for up to 24 hours and then says that there is no summary.
- **State:** `docker compose ps writer` (`starting`, then `healthy`), `docker compose logs writer-model writer`, or **Settings**, **Services**, **Our own language model**.
- **Another model or none:** `OWN_WRITER=` in `.env` with `gemma-4-e2b` (smaller), `gemma-4-e4b`, `gemma-4-12b` (larger, about 10 GB of free memory) or `off`, then `docker compose up -d`. An earlier model stays in the volume.

**Graphics card.** Compose cannot ask for a card only if there is one, so it is used when Docker passes cards on by default. If the log of `writer` says that Docker does not pass it on, install NVIDIA's driver and Container Toolkit on the server and run this once. **It restarts all containers on the server**, also those of other projects:

```bash
sudo nvidia-ctk runtime configure --runtime=docker --set-as-default
sudo systemctl restart docker
docker compose up -d --force-recreate writer
docker compose logs writer | grep 'raphics card'
```

**Measure it on the server** before you rely on it:

```bash
./infra/measure-writer.sh
```

It asks ten questions with invented conversations in Persian, Arabic, English and French. Four of them hold an instruction to the model that it must not follow, and one is as long as a transcript can be. It prints the sentences, the speed, memory, processors and card, and saves everything in `writer-measurement-….txt`, which holds nothing about real people. For a part only: `./infra/measure-writer.sh --only fa`. Somebody who speaks the language must read the sentences: a computer cannot see whether they are true. **Until then, choose "Nobody" under Settings, Reports, if real cases are being reviewed.**

**Another server of your own** with OpenAI's interface and JSON schemas: set `OWN_WRITER=off`, its address in `WRITER_URL` (such as `http://the-address:8080/v1`), `WRITER_MODEL`, `WRITER_API_KEY` if it needs one, and `WRITER_OUTSIDE=false`. Then `docker compose up -d`.

**With another company.** It gets only coded findings: no name, no document number, no transcript. Set `OWN_WRITER=off`, its address, model and key, and `WRITER_OUTSIDE=true`. Then choose **Another company** and write down where the permission is filed.

If the model fails, the report says so and its findings are complete.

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
- **Logs:** `docker compose logs -f api worker engine writer officer`. They hold request numbers and routes, never names, addresses or tokens.
- **Webhooks that failed:** the reviewers' site, page *Webhooks*, button *Send again*.
