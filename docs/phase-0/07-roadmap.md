# 7. Roadmap

No durations are given for vendor, legal or testing work: there is no basis for them yet.

## 7.1 Order

The owner chose the spec's order on 24 December 2026: Phases 1 to 7 as a standalone product, then WingoBingo. An earlier WingoBingo connection was proposed because Curaçao compliance is reported as due on 1 February 2027; it was not chosen, so that date is met by the existing process.

## 7.2 Phases and exit tests

Numbers follow the spec.

| Phase | Delivers | Finished when |
|---|---|---|
| **1 Core** | Tenants, signed API, cases, workflow, sessions, grant exchange, web app in guided mode, uploads, review screen, webhooks, audit, platform simulator | The simulator creates a case, a user completes it on a phone, a reviewer decides, the simulator receives a signed event. Cross-tenant tests pass on every endpoint |
| **2 Voice officer** | Agent, Persian voice, fallback, tool limits | Native speakers accept the voice; a prompt-injection set cannot move the workflow; closing the call and returning resumes the step |
| **3 Video officer** | Avatar adapter, call layout | A test proves the avatar vendor cannot receive the user's media; avatar failure falls back to voice |
| **4 Recording** | Egress, consent, hashes, transcripts, player | Recording survives a browser crash; nothing is recorded before consent |
| **5 Engines** | Document, liveness, face match, declaration | Measured false accept and reject rates on authorised data; engine outage leads to a human |
| **6 Admin** | Rules, reports, costs, roles | Dry run matches the live result; every report sentence links to evidence |
| **7 Validation** | Load, security, privacy | Checklist in section 6.7 complete |
| **8 WingoBingo** | Login and withdrawal enforcement | Restrictions hold against direct API calls, not only in the site |

## 7.3 What Phase 8 will touch (read only so far)

| Place | Why |
|---|---|
| `backend/src/services/UserService.js`, `resolveSession()` | Runs for each authenticated request, so an existing login is restricted at once |
| `backend/src/routes/index.js`: `/withdraw/request-otp`, `/createWithdraw` | Withdrawal check |
| Deposit routes | Needed for the deposit trigger; not yet traced |
| `user_nationalcards` table and the admin user dossier | Existing KYC data. No code using the table was found in `backend/src` or `WingoBingo/src`; decide whether old rows are kept or imported |
| `WingoBingo/content/legal/{en,fa,ar,fr}/kyc-policy.json` | Threshold and email procedure will be out of date |
| Telegram and partner sessions | They pass the same session check and need their own redirect behaviour |

Rollout: a tenant flag, first report-only, then new cases only, then everyone.

## 7.4 Dependencies

```mermaid
flowchart LR
  L[Legal: gambling, biometrics] --> V[Provider approvals]
  V --> P2[Phase 2 voice]
  V --> P3[Phase 3 video]
  Q[Biometric quotes and contract] --> P5[Phase 5 engines]
  P1[Phase 1 core] --> P2 & P5 & P8[Phase 8 WingoBingo]
  P2 --> P3
  P2 --> P4[Phase 4 recording]
```

Phase 1 depends on no AI vendor.

## 7.5 Main risks

| Risk | Response |
|---|---|
| All voice vendors refuse gambling | Self-hosted Persian voice, or guided mode without voice |
| 1 February date | Existing human process, agreed with Legal |
| Biometric engine too expensive | Human comparison with recorded declaration, for high-risk cases only |
| Persian quality too low | English or guided mode; do not launch a poor voice |
| Too few reviewers | Measure the queue in Phase 1 before widening the trigger |
