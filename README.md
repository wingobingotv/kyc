# WingoBingo KYC

An independent identity check that any platform can use through a signed API. A platform opens a case, the user completes it on their phone, a person decides, and the platform gets a signed message. It shares no database, cookie or code with a platform.

| Folder | What it is |
|---|---|
| `apps/api` | API, background worker and command line |
| `apps/web` | The user's site, `kyc.wingobingo.tv` |
| `apps/admin` | The reviewers' site, `admin.kyc.wingobingo.tv` |
| `apps/platform-simulator` | A pretend platform for tests, and an example of how to call us |
| `packages/ui` | Shared parts of both sites: languages, theme, controls |
| `docs/openapi.yaml` | The API as it is now. A test keeps it true |
| `docs/phase-1.md` | What Phase 1 delivered, what is missing, and why it differs from the plan |
| `docs/phase-0/` | Research, architecture, threat model and roadmap, as approved |

## Checks

Node 24. No database or other service is needed: the tests run the real migration on an embedded PostgreSQL.

```bash
npm ci
npm run check     # generates the database client, then types, ESLint and tests
npm run build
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

## Connecting a real platform

The platform makes an Ed25519 key pair and keeps the private half. We register the public half with `tenant:create`, `key:add` and `webhook:add` as above. `apps/platform-simulator/src/platform.ts` shows signing, checking our webhooks and comparing the state after an outage.

## Operation

- **Update:** `git pull && docker compose up -d --build`. Migrations run first; the API starts only if they succeed. If they fail, the running version is already stopped, so read `docker compose logs setup` at once.
- **Backup:** `./infra/backup.sh /path/to/folder`, daily by cron, and copy the folder to another machine. It holds everything except `KYC_MASTER_KEY`, which belongs somewhere else.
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
- **Logs:** `docker compose logs -f api worker`. They hold request numbers and routes, never names, addresses or tokens.
- **Webhooks that failed:** the reviewers' site, page *Webhooks*, button *Send again*.
