# 5. State machines

Six kinds of status are kept apart. A failed recording never changes a case by itself, and a dropped call never fails a step.

## 5.1 Case

```mermaid
stateDiagram-v2
  [*] --> REQUIRED
  REQUIRED --> INVITED: notification sent
  REQUIRED --> IN_PROGRESS: session starts
  INVITED --> IN_PROGRESS: session starts
  IN_PROGRESS --> SUBMITTED: all mandatory evidence present
  SUBMITTED --> PROCESSING: engines queued
  PROCESSING --> UNDER_REVIEW: results ready or inconclusive
  PROCESSING --> TECHNICAL_ERROR: retries exhausted
  TECHNICAL_ERROR --> PROCESSING: retried
  TECHNICAL_ERROR --> UNDER_REVIEW: sent to a human
  UNDER_REVIEW --> APPROVED: reviewer
  UNDER_REVIEW --> REJECTED: reviewer
  UNDER_REVIEW --> RESUBMISSION_REQUIRED: reviewer
  RESUBMISSION_REQUIRED --> IN_PROGRESS: user returns
  REQUIRED --> EXPIRED: deadline
  INVITED --> EXPIRED: deadline
  IN_PROGRESS --> EXPIRED: deadline
  RESUBMISSION_REQUIRED --> EXPIRED: deadline
  EXPIRED --> INVITED: deadline extended
  REQUIRED --> CANCELLED
  INVITED --> CANCELLED
  IN_PROGRESS --> CANCELLED
  UNDER_REVIEW --> CANCELLED
  APPROVED --> [*]
  REJECTED --> [*]
  CANCELLED --> [*]
```

| Transition | Who may do it |
|---|---|
| To APPROVED or REJECTED | A human reviewer with the permission. **Never the AI, and no automatic approval in the first release** |
| To RESUBMISSION_REQUIRED | Reviewer, naming the steps to repeat |
| To CANCELLED or an extended deadline | Tenant API or administrator |
| To EXPIRED | Worker, at `due_at` |
| Everything else | Workflow engine |

APPROVED, REJECTED and CANCELLED are final. A later check is a new case linked to the old one. An appeal against a rejection also opens a linked case, assigned to a different reviewer.

## 5.2 Step order

```mermaid
flowchart LR
  A[WELCOME] --> B[DEVICE_CHECK] --> C[DOCUMENT_SELECTION] --> D[DOCUMENT_FRONT]
  D --> E{Back needed?}
  E -->|yes| F[DOCUMENT_BACK] --> G[DOCUMENT_ANALYSIS]
  E -->|no| G
  G --> H[ACTIVE_LIVENESS] --> I[PASSIVE_LIVENESS] --> J[FACE_MATCHING]
  J --> K[VIDEO_DECLARATION] --> L[EVIDENCE_VALIDATION] --> M[SUBMITTED]
  M --> N[UNDER_REVIEW]
```

Consent is recorded in `WELCOME`; no camera, microphone or recording starts before it.

## 5.3 Step

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> ACTIVE
  ACTIVE --> CAPTURED: evidence stored and hashed
  CAPTURED --> CHECKING
  CHECKING --> PASSED
  CHECKING --> RETRY: fixable, attempts left
  CHECKING --> NEEDS_REVIEW: inconclusive or attempts used
  RETRY --> ACTIVE
  PENDING --> NOT_APPLICABLE: by workflow rule
  PASSED --> ACTIVE: reopened by resubmission
  NEEDS_REVIEW --> ACTIVE: reopened by resubmission
```

- `NEEDS_REVIEW` lets the user continue. They are not told that a fraud signal was raised.
- A resubmission reopens only the named steps and whatever depends on them: a new document front also reopens analysis and face matching.
- Old evidence is marked superseded, not overwritten.

## 5.4 Other statuses

| Kind | Values |
|---|---|
| Session | CREATED, ACTIVE, DISCONNECTED, ENDED, EXPIRED, REVOKED |
| Recording | WAITING_CONSENT, STARTING, RECORDING, FINALIZING, COMPLETED, FAILED, DELETED |
| Notification | QUEUED, SENT, DELIVERED, FAILED, SUPPRESSED |
| Job | QUEUED, RUNNING, SUCCEEDED, RETRYING, DEAD |
| External restriction | REQUESTED, ACKNOWLEDGED, APPLIED, RELEASED, FAILED |

DISCONNECTED becomes ACTIVE again when the user returns. A user has one active session; opening a second device asks to move the session there and revokes the first.

## 5.5 Restrictions on the external platform

This service says what is required. The platform decides and enforces.

| Situation | Suggested restriction for WingoBingo |
|---|---|
| Threshold reached by a deposit | Deposits and withdrawals off, play allowed |
| Threshold reached by a withdrawal | Account frozen |
| Submitted, waiting for review | Unchanged until a decision |
| Approved | Released |
| Not completed in 30 days | Operator closes the account under its own procedure |

Based on the reported Curaçao rules; Legal must confirm. In every state the user can still reach support, account information, privacy rights and complaints.
