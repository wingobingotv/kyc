# 2. Architecture

Proposed. Not approved.

## 2.1 Principles

1. **The workflow engine decides; the AI talks.** The language model can call a short list of scoped tools. None of them can approve, reject, skip a step or write a result.
2. **An independent service.** Own repo, PostgreSQL database, storage, secrets and domains. It never reads the WingoBingo database, and WingoBingo never reads this one.
3. **Every vendor sits behind an adapter**, so a refused contract costs an adapter, not a redesign.
4. **When something is unavailable, the case goes to a human.** Nothing fails into a pass.
5. **Personal data goes to as few parties as possible.** ID images and the user's camera are not sent to the conversation model or the avatar vendor.

## 2.2 System context

```mermaid
flowchart LR
  U[User browser] -->|HTTPS| W[KYC web app<br/>kyc.wingobingo.tv]
  U <-->|WebRTC| LK[LiveKit]
  R[Reviewer] -->|HTTPS + MFA| AD[KYC admin app]
  W --> API[KYC API<br/>api.kyc.wingobingo.tv/v1]
  AD --> API
  P[WingoBingo backend] -->|signed requests| API
  API -->|signed webhooks| P
  API --> PG[(PostgreSQL)]
  API --> S3[(Private object storage)]
  LK <--> AG[AI officer worker]
  AG -->|scoped tools| API
  AG --> V[Speech, LLM and avatar adapters]
  LK --> EG[Egress] --> S3
```

## 2.3 Components

```mermaid
flowchart TB
  subgraph Public
    WEB[web: Next.js]
    ADMIN[admin: Next.js]
  end
  subgraph Core
    API[api: Hapi + TypeScript]
    WF[workflow engine<br/>library inside api]
    WK[worker: outbox, jobs,<br/>webhooks, reminders, retention]
  end
  subgraph Media
    LK[LiveKit server]
    AG[agent: Python, LiveKit Agents]
    EG[Egress]
  end
  subgraph Verification
    VIS[vision: FastAPI, OCR, quality,<br/>document rules]
    BIO[biometric engine<br/>vendor container]
  end
  PG[(PostgreSQL)]
  MQ[(RabbitMQ)]
  RD[(Redis)]
  OS[(Object storage)]
  WEB & ADMIN --> API
  API --- WF
  WF --> PG
  PG -->|outbox| WK --> MQ
  MQ --> VIS & BIO
  VIS & BIO --> OS
  AG --> API
  AG --- LK --- EG --> OS
  LK --- RD
  API --- RD
```

| Component | Owns | Must not |
|---|---|---|
| `api` | Cases, sessions, workflow, evidence access, admin, audit | Call a vendor inside a database transaction |
| `worker` | Outbox, webhook delivery, reminders, expiry, retention, reconciliation | Hold state that is not in PostgreSQL |
| `agent` | The live conversation | Use database or storage credentials |
| `vision` | OCR, image quality, document rules | Return a missing field as a guess |
| `web` | User screens in fa, ar and en | Decide whether a step passed |
| `admin` | Review queue, reports, settings | Receive provider keys |
| `platform-simulator` | A pretend external platform for testing | Run in production |

Proposed repo layout: `apps/{api,worker,web,admin,platform-simulator}`, `services/{agent,vision}`, `packages/{contracts,domain,ui}`, `infra/`.

## 2.4 One verification, end to end

```mermaid
sequenceDiagram
  participant P as External platform
  participant A as KYC API
  participant B as Browser
  participant O as AI officer
  participant V as Verification engines
  participant H as Human reviewer
  P->>A: POST /verification-cases (signed, idempotent)
  A-->>P: 201 case
  A-->>P: webhook verification.required
  P->>A: POST /verification-sessions
  A-->>P: one-time grant, 60 s
  P->>B: redirect with grant
  B->>A: exchange-token (grant used once)
  A-->>B: HttpOnly session cookie, room token
  B->>O: joins the room
  loop each required step
    O->>A: get_current_step
    A-->>O: step, allowed tools, text
    B->>A: capture upload
    A->>V: job
    V-->>A: result and engine version
    A-->>O: step result
  end
  A->>A: evidence complete, status SUBMITTED
  A-->>P: webhook verification.submitted
  H->>A: approve, reject or resubmission
  A-->>P: webhook with the decision
```

## 2.5 AI officer

**Tools:** `get_current_step`, `explain_step`, `start_capture`, `request_retry`, `start_liveness_challenge`, `show_declaration`, `request_human_support`, `pause_session`. The API checks each call against the current step; the agent's token covers one session only.

**Input it receives:** language, step name, approved instruction text, result codes such as `GLARE`, and the user's first name if the tenant allows it.
**Input it never receives:** document images, ID numbers, face scores, risk reasons, other cases.

The legally important lines (AI disclosure, recording notice, declaration) are fixed approved text and are not generated.

**Fallback order:** video officer → voice officer → on-screen guided steps → human support. Each level finishes the same workflow, so an AI outage never blocks a user.

## 2.6 Media and recording

- A LiveKit deployment separate from the show streaming one, so access and failures stay apart.
- The avatar participant's token has subscribing disabled.
- Egress writes the official recording to storage: a composite, plus separate user and officer audio. The browser is never the source of record.
- Recording starts only after recorded consent. If recording fails, the user is told, and policy decides whether to continue or pause.
- Each file is hashed when finished; the hash goes into the audit log.

## 2.7 Failure handling

| Failure | Behaviour |
|---|---|
| Browser closed or refreshed | Same step resumes from PostgreSQL; accepted evidence is kept |
| Agent crashes | LiveKit dispatches a new one, which reads the current step |
| Avatar or voice vendor down | Next fallback level |
| Biometric engine down | Job retries, then `TECHNICAL_ERROR` on the step and human review |
| Storage unavailable | Upload refused, step stays open, never marked captured |
| Webhook endpoint down | Exponential backoff for 72 hours, dead letter, manual resend, reconciliation |
| Cost limit reached | Voice or guided mode, or human review; no mandatory step is skipped |

## 2.8 Infrastructure (item 22)

Planning figures [A] for about 10 simultaneous sessions, except Egress, which is LiveKit's documented minimum.

| Role | Size |
|---|---|
| API, worker, web, admin | 4 vCPU, 8 GB |
| PostgreSQL 18 | 4 vCPU, 16 GB, encrypted disk, point-in-time recovery |
| RabbitMQ, Redis | 2 vCPU, 4 GB |
| LiveKit | 4 vCPU, 8 GB, public UDP, TURN on 443 |
| Egress | **4 vCPU, 4 GB minimum per instance**; a composite uses 2–6 CPUs, so 10 at once may need 20–60 vCPU |
| Agent workers | 8 vCPU, 16 GB; more if bitHuman renders here |
| Vision | 8 vCPU, 16 GB; GPU optional |
| Biometric engine | Vendor specification |
| LLM, only if self-hosted | One 80 GB-class GPU |

Egress is the scaling bottleneck. Recording separate tracks and composing them later removes most of that peak.

Three environments: local tests, staging with synthetic data only, and production. Metrics and traces go to Prometheus, Grafana and OpenTelemetry, with personal data removed before export.

## 2.9 Decisions proposed

| # | Decision | Reason |
|---|---|---|
| 1 | Ed25519 signatures in the format the partner and agent gateways already use | One signing scheme across the company; no shared secret to leak |
| 2 | Workflow as a versioned library inside `api`, not a separate engine | One transaction covers state, audit and outbox |
| 3 | PostgreSQL row-level security as well as application checks | Two independent barriers between tenants |
| 4 | Prisma 7, not 8 | Version 8 is two days old and changes the migration model |
| 5 | SeaweedFS or S3, not MinIO | MinIO community is archived |
| 6 | On-screen guided mode built before the AI officer | It is the fallback, and it makes the core useful on its own |
