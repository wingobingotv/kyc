# WingoBingo KYC: Phase 0 approval package

24 December 2026 · DEV-417 · **Approved to proceed to Phase 1.**

These documents are kept as they were approved. What was built, and where it differs: [Phase 1](../phase-1.md). The API as it is now: [openapi.yaml](../openapi.yaml).

## Owner decisions, 24 December 2026

| # | Question | Decision |
|---|---|---|
| 1 | Order of work | **The spec's order**: Phases 1 to 7 standalone, WingoBingo last (Phase 8) |
| 2 | Are players located in Iran? | **No.** Persian-speaking users are outside Iran |
| 3 | Sanctions, PEP screening and address collection | **Out of scope: handled elsewhere** |

Consequence of decision 1: this platform will not be the means of meeting the reported Curaçao date of 1 February 2027. That duty has to be met by the existing process.

## Still open

| # | Open point | Stops | Working choice until then |
|---|---|---|---|
| 1 | Written approval from each AI vendor for a gambling operator's KYC. ElevenLabs and OpenAI prohibit real-money gambling | Phases 2 and 3 with real users | Azure Persian voices; no ElevenLabs or OpenAI |
| 2 | Avatar vendor | Phase 3 | Compare bitHuman self-hosted with LiveAvatar LITE |
| 3 | Biometric engine contract | Automatic liveness and face match in Phase 5 | Quotes from FaceTec, Veridas and Regula; results stay `NOT_CONFIGURED` and go to a person |
| 4 | No confirmed vendor for the Iranian national card | Automatic checks of that card | Mandatory human review |
| 5 | Storage | Production | S3-compatible adapter: SeaweedFS or Amazon S3 |
| 6 | Data Protection Impact Assessment and retention periods | Production | Proposed defaults in the database document |

None of these stops Phase 1. The final decision on a case is always made by a person in the first release.

## Contents

| File | Spec items |
|---|---|
| [01 Research report](01-research-report.md) | 1–14, 23–27 |
| [02 Architecture](02-architecture.md) | 15, 22 |
| [03 Database](03-database.md) | 16 |
| [04 API and webhooks](04-api-and-webhooks.md), [openapi.yaml](openapi.yaml) | 17, 18 |
| [05 State machines](05-state-machines.md) | 19 |
| [06 Threat model](06-security-threat-model.md) | 21 |
| [07 Roadmap](07-roadmap.md) | 28 |
| [UI preview](../ui/preview.html) | 20 |

## What has not been verified

- The Curaçao regulation was read through trade press, not in its own text.
- Alibaba's gambling and sanctions terms, and Regula's current list of Iranian documents, were not checked.
- No voice, avatar, OCR or biometric engine has been tried.
- The cost figures exclude biometrics, screening, servers and staff.
