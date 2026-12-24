# 3. Database design

PostgreSQL 18, Prisma 7. All 37 entities in section 46 of the spec are covered. Additions are marked **+**.

## 3.1 Rules for every table

- `id` is a UUIDv7. External systems see it with a prefix (`case_…`, `evt_…`).
- `tenant_id` on every tenant-owned table, **row-level security** on, and composite foreign keys `(tenant_id, id)`, so a row cannot reference another tenant's row even through a bug.
- Times are `timestamptz` in UTC.
- Media is never in PostgreSQL: only object key, SHA-256, size and type.
- Names, document numbers, dates of birth and addresses are encrypted per field with a tenant data key.
- Enum changes only add values.

## 3.2 Case core

```mermaid
erDiagram
  Tenant ||--|| TenantConfiguration : has
  Tenant ||--o{ ApiCredential : "authenticates with"
  Tenant ||--o{ ExternalUserReference : owns
  Tenant ||--o{ VerificationWorkflow : defines
  VerificationWorkflow ||--o{ WorkflowVersion : versions
  ExternalUserReference ||--o{ VerificationCase : has
  WorkflowVersion ||--o{ VerificationCase : "pinned by"
  VerificationCase ||--o{ VerificationStep : contains
  VerificationStep ||--o{ StepAttempt : records
  VerificationCase ||--o{ VerificationSession : "worked in"
  VerificationSession ||--o{ AuthGrant : "opened by"
  VerificationCase ||--o{ ConsentRecord : needs
  VerificationCase ||--o{ VerificationTimelineEvent : logs
  VerificationCase ||--o{ ExternalRestriction : requests

  VerificationCase {
    uuid id PK
    uuid tenant_id FK
    uuid external_user_ref_id FK
    uuid workflow_version_id FK
    enum status
    int version "optimistic lock"
    string reason_code
    string language
    enum call_mode
    timestamptz due_at
    timestamptz decided_at
  }
  VerificationStep {
    uuid id PK
    uuid case_id FK
    enum type
    enum status
    int position
    bool mandatory
    int max_attempts
  }
  StepAttempt {
    uuid id PK
    uuid step_id FK
    uuid session_id FK
    int number
    enum outcome
    string outcome_code
  }
  AuthGrant {
    uuid id PK
    bytes token_hash UK
    timestamptz expires_at
    timestamptz used_at
  }
```

`ApiCredential` +, `AuthGrant` +, `ConsentRecord` + (text version, language, time) and `ExternalRestriction` + (what we asked the platform to apply and what it confirmed).

## 3.3 Evidence and results

```mermaid
erDiagram
  VerificationCase ||--o{ VerificationEvidence : collects
  StepAttempt ||--o{ VerificationEvidence : produces
  VerificationEvidence ||--o| IdentityDocument : "is image of"
  IdentityDocument ||--o{ ExtractedDocumentField : yields
  StepAttempt ||--o{ LivenessChallenge : issues
  StepAttempt ||--o{ BiometricResult : yields
  StepAttempt ||--o| VideoDeclaration : yields
  VerificationSession ||--o{ Recording : captured
  Recording ||--o{ RecordingTrack : has
  Recording ||--o| Transcript : has
  Transcript ||--o{ TranscriptSegment : has
  VerificationCase ||--o| AIReport : has
  AIReport ||--o{ AIReportVersion : versions
  VerificationEvidence ||--o{ EvidenceAccessGrant : "viewed through"

  VerificationEvidence {
    uuid id PK
    uuid attempt_id FK
    enum kind
    string object_key
    bytes sha256
    int version
    timestamptz superseded_at
    timestamptz delete_after
  }
  ExtractedDocumentField {
    uuid id PK
    uuid document_id FK
    string name
    bytes original_enc
    bytes normalized_enc
    numeric confidence
    enum source "OCR MRZ BARCODE USER REVIEWER"
  }
  BiometricResult {
    uuid id PK
    uuid attempt_id FK
    enum kind
    enum verdict "PASS FAIL INCONCLUSIVE NOT_CONFIGURED"
    numeric score "null unless the engine returned one"
    string engine
    string engine_version
    string model_version
    string threshold_version
  }
```

`EvidenceAccessGrant` + records who opened what, and why.

Biometric templates are not stored. Matching compares two images for one case and discards the templates.

## 3.4 Operations

```mermaid
erDiagram
  Tenant ||--o{ AIOfficerProfile : configures
  Tenant ||--o{ AIProviderConfiguration : configures
  Tenant ||--o{ VerificationRule : defines
  Tenant ||--o{ RiskEvent : receives
  VerificationRule ||--o{ RuleExecution : ran
  RiskEvent ||--o{ RuleExecution : triggered
  RuleExecution |o--o| VerificationCase : created
  Tenant ||--o{ WebhookEndpoint : registers
  OutboxEvent ||--o{ WebhookDelivery : "sent as"
  WebhookEndpoint ||--o{ WebhookDelivery : receives
  VerificationCase ||--o{ Notification : sends
  Tenant ||--o{ Administrator : employs
  AdministratorRole ||--o{ Administrator : grants
  Administrator ||--o{ AdministratorNote : writes
  VerificationCase ||--o{ AdministratorNote : about
  Tenant ||--o{ AuditEvent : logs
  VerificationCase ||--o{ UsageRecord : consumes
  UsageRecord ||--o| CostRecord : priced
  Tenant ||--o{ RetentionPolicy : sets
```

Also `OutboxEvent` +, `IdempotencyKey` + and `JobRecord` +.

## 3.5 Constraints that carry the business rules

| Rule | Enforced by |
|---|---|
| One open case per user and workflow | Partial unique index on open statuses |
| The same risk event is processed once | Unique `(tenant_id, source_event_id)` |
| A repeated create returns the first case | Unique `(tenant_id, key)` with a request hash |
| A grant works once | `UPDATE … SET used_at = now() WHERE used_at IS NULL AND expires_at > now()` |
| No lost updates between reviewers | `version` checked on every case update |
| State and event never disagree | Case update, timeline, audit and outbox in **one transaction** |
| A running case keeps its workflow | Case references `WorkflowVersion`; published versions cannot be edited |
| Audit cannot be rewritten | Application role has INSERT and SELECT only; each row holds the previous row's hash |

Main indexes: cases by `(tenant_id, status, due_at)`, timeline by `(case_id, created_at)`, unsent outbox rows (partial), evidence by `delete_after`.

## 3.6 Object storage

Keys follow the spec: `tenant/{tenantId}/cases/{caseId}/{documents|facial-evidence|liveness|declarations|recordings|transcripts|reports}/{uuid}`. No name, email or ID number appears in a key.

- Browsers upload with a five-minute signed URL limited to one key, type and size.
- A file is accepted only after the server checks its real type, size and malware scan.
- Reviewers get a 60-second signed URL, only with a stated reason, and it is audited.
- Deletion removes the object and its versions, then destroys the key. A legal hold stops it.

## 3.7 Retention (defaults, for Legal to confirm)

| Data | Proposed |
|---|---|
| Identity record and decision | 5 years after the relationship ends |
| Document images | 5 years |
| Liveness frames and selfies | As short as law allows; proposed 90 days after a decision |
| Session recording | Tenant setting; needs Legal |
| Abandoned cases | 30 days |
| Audit log | 5 years at least |
