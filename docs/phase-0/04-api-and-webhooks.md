# 4. API and webhooks

Base URL `https://api.kyc.wingobingo.tv/v1`. The machine-readable draft is [openapi.yaml](openapi.yaml). It includes every endpoint from section 43 of the spec, plus those marked **+**.

## 4.1 Who calls, and how they prove it

| Caller | Authentication |
|---|---|
| Tenant backend | Ed25519 signed request |
| User browser | HttpOnly KYC session cookie + CSRF token |
| Administrator | HttpOnly admin cookie after MFA + CSRF token |
| AI officer worker | Short-lived token for one session, tools only |

The tenant always comes from the credential. A tenant id in a body or query is refused.

## 4.2 Request signing

Same format as WingoBingo's partner and agent gateways, with its own context so signatures cannot be swapped between systems.

```
X-WB-Key-Id:     key id
X-WB-Timestamp:  Unix seconds, ±300 s accepted
X-WB-Nonce:      16–64 of [A-Za-z0-9_-], used once per key
X-WB-Signature:  v1=<base64 Ed25519 signature>
```

Signed text, one per line, no final newline:

```
WB-KYC-V1 platform->kyc
<METHOD>
<path and query exactly as sent>
<timestamp>
<nonce>
<hex SHA-256 of the raw body>
```

Webhooks use `WB-KYC-V1 kyc->platform`. We store only the tenant's public key and publish ours at `GET /v1/keys` **+**.

## 4.3 Conventions

- **Idempotency:** `Idempotency-Key` is required on every tenant POST. Same key and body returns the first response; same key with another body returns `409 IDEMPOTENCY_CONFLICT`. Keys last 24 hours.
- **Concurrency:** decisions carry `expected_version`; a stale one returns `409 VERSION_CONFLICT`.
- **Lists:** `?limit=50&cursor=…`, newest first.
- **Errors:** one shape. `message` is for developers; screens translate `code`.

```json
{
  "error": {
    "code": "CASE_NOT_REVIEWABLE",
    "message": "The case is not under review.",
    "request_id": "req_01JG…",
    "details": []
  }
}
```

| HTTP | Codes |
|---|---|
| 400 | `VALIDATION_FAILED` |
| 401 | `SIGNATURE_INVALID`, `SESSION_EXPIRED`, `GRANT_INVALID` |
| 403 | `FORBIDDEN`, `MFA_REQUIRED` |
| 404 | `NOT_FOUND`, also used for another tenant's data |
| 409 | `VERSION_CONFLICT`, `IDEMPOTENCY_CONFLICT`, `CASE_NOT_REVIEWABLE`, `STEP_NOT_ACTIVE` |
| 422 | `WORKFLOW_UNSUPPORTED` |
| 429 | `RATE_LIMITED` with `Retry-After` |
| 503 | `PROVIDER_UNAVAILABLE` |

## 4.4 Creating a case

`POST /verification-cases` takes the body in section 44 of the spec. If the user already has an open case for that workflow, the answer is `200` with that case instead of a second one. A new case is `201`.

`required_steps` may only add steps to the workflow. It cannot remove a mandatory one.

## 4.5 Opening the KYC site

1. The user logs in to the platform. Its backend sees that verification is required.
2. It calls `POST /verification-sessions` with the case, the user and an allowed return URL.
3. It receives `redirect_url` containing a random grant that is valid for 60 seconds and works once.
4. The KYC site posts the grant to `/verification-sessions/exchange-token`, receives its cookie and removes the grant from the address bar.

The email link holds a separate opaque token. It leads to the platform's login and never opens a session by itself.

## 4.6 User and officer endpoints +

| Endpoint | Purpose |
|---|---|
| `GET /me/verification` | Current case, step and allowed actions |
| `POST /me/consents` | Record consent with the text version |
| `POST /me/steps/{stepId}/uploads` | Get a signed upload URL |
| `POST /me/steps/{stepId}/complete` | Say the upload is finished; the server then checks it |
| `POST /me/steps/{stepId}/challenges` | Get the next liveness challenge |
| `POST /me/room-token` | Join the call |
| `POST /me/support-requests` | Ask for a person or the alternative route |
| `POST /agent/tools/{tool}` | One scoped tool call from the officer |

## 4.7 Webhooks

Types are the 15 in section 45 of the spec: `verification.*` (12), `recording.completed`, `recording.failed` and `report.generated`.

```json
{
  "id": "evt_01JG2V7M5X8Q",
  "type": "verification.approved",
  "version": 1,
  "occurred_at": "2027-01-12T09:14:22.518Z",
  "tenant": "wingobingo",
  "data": {
    "case_id": "case_01JG2TQ4",
    "external_user_id": "user_10482",
    "status": "APPROVED",
    "case_version": 14
  }
}
```

No names, documents, scores or reasons are included. The platform calls the API if it is allowed to know more.

**Receiver rules**

1. Check signature, timestamp and nonce against the raw bytes.
2. Store `id`; if already stored, answer `200` and stop.
3. Ignore an event whose `case_version` is lower than the one already stored: events can arrive out of order.
4. Answer `2xx` within 10 seconds and do the work afterwards.

**Delivery:** at least once. Retries after 10 s, 1 min, 5 min, 30 min, 2 h, 6 h, then every 12 h up to 72 hours. Then the event is dead-lettered, an alert is raised, and an administrator can resend it with the same `id`.

**Reconciliation:** `GET /verification-cases?updated_since=…` lets the platform compare its state hourly. A missed event can therefore delay a release, but cannot lose it.

## 4.8 If the KYC service is down

The platform uses its own saved status. A user already marked as restricted stays restricted, and an unrestricted user is not blocked. Withdrawals over the threshold wait instead of passing.

## 4.9 Rate limits (starting values)

| Caller | Limit |
|---|---|
| Tenant | 600 requests/min |
| Grant exchange | 10/min per IP |
| User session | 120/min; 20 uploads per step |
| Evidence access | 60/min per reviewer, with an alert above normal use |
