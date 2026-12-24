# 6. Security and threat model

## 6.1 What is protected

1. Identity documents, selfies and recordings: a leak cannot be undone.
2. The verification decision: a false approval opens the platform to fraud and laundering.
3. Tenant boundaries.
4. Signing keys, provider keys and data keys.

## 6.2 Trust boundaries

```mermaid
flowchart LR
  subgraph Untrusted
    B[Browser and camera]
    D[Document text and speech]
  end
  subgraph Partly trusted
    T[Tenant backend]
    X[AI, speech and avatar vendors]
    L[Language model output]
  end
  subgraph Trusted
    A[API and workflow engine]
    S[(Database and storage)]
  end
  B --> A
  D --> L --> A
  T --> A
  A --> X
  A --> S
```

The language model's output is treated like user input.

## 6.3 Threats

Remaining risk is our judgement after the listed controls.

| # | Threat | Controls | Remaining |
|---|---|---|---|
| 1 | Deepfake or injected video passes liveness | Certified engine with injection detection, random server-made challenges, spoken random code, human review | **High** |
| 2 | Virtual camera in a desktop browser | Engine signals; policy can require a phone; treated as a review signal, not proof | **High** |
| 3 | Forged or altered document | Tamper checks, field consistency, document engine, mandatory review for Iranian cards | **High** |
| 4 | Someone else completes the KYC | Face match, declaration, account login needed as well as the link | Medium |
| 5 | A person is coerced or coached | Officer offers private human support; reviewer guidance | Medium |
| 6 | Stolen email link | Link only identifies the case; the platform login is still required; no evidence is shown to the user after submission | Low |
| 7 | Stolen or replayed grant | 60 seconds, single use, stored as a hash, bound to tenant, user, case, audience and nonce | Low |
| 8 | Prompt injection by speech or text on a document | Model has no powerful tool; the API checks every call; document text never enters the prompt | Low |
| 9 | Model invents a result | Results come only from engines; the report must reference stored evidence ids or is refused | Low |
| 10 | One tenant reads another's data | Tenant from credentials, row-level security, composite keys, automated cross-tenant tests on every endpoint | Low |
| 11 | Reviewer browses or exports identities | Least privilege, reason required, 60-second links, watermark, volume alerts, no bulk export | Medium |
| 12 | Corrupt reviewer approves a fraudster | Audit, sampling, second approval for high risk, reviewer never takes own or related cases | Medium |
| 13 | Avatar vendor receives the user's camera | Token without subscribe, test that proves it, vendor on a separate participant | Low |
| 14 | Forged webhook | Ed25519, 300-second window, nonce, event id | Low |
| 15 | Webhook used to reach internal systems | HTTPS only, private and metadata addresses blocked after DNS lookup, no redirects | Low |
| 16 | Malicious upload | Real type check, size limit, malware scan, image re-encoded before display | Low |
| 17 | Personal data in logs or traces | Allow-list logging, redaction tests, no request bodies | Low |
| 18 | Cost or denial-of-service attack | Session needs a case; limits per user and tenant; one active session; budget alerts | Low |
| 19 | Rejected user is told how detection works | Neutral reasons to the user, details to reviewers only | Low |
| 20 | Vulnerable dependency or model file | Lockfiles, image scanning, model files pinned by hash | Medium |

Threats 1–3 are why approval stays with a person.

## 6.4 Access

| Role | Can | Cannot |
|---|---|---|
| Reviewer | Open assigned cases, decide, ask for resubmission | Change settings, export |
| Senior reviewer | Appeals, second approvals, reassignment | Change providers |
| Compliance | Read cases, audit, legal hold | Decide own escalations |
| Tenant administrator | Rules, branding, templates, users | Read evidence by default |
| Platform operator | Health, providers, cost | Read evidence |

Every administrator uses MFA (passkey preferred). Changing providers, thresholds, retention or roles needs a fresh MFA check and is audited.

## 6.5 Browser security

- Session cookie: `HttpOnly`, `Secure`, `SameSite=Lax`, host-only. No cookie is shared across `wingobingo.tv` subdomains.
- CSRF token on every state change; strict CORS list; exact redirect allow-list.
- Content Security Policy with nonces; framing denied; camera and microphone allowed for this origin only.
- The grant is removed from the address bar immediately, and `Referrer-Policy: no-referrer` is set.

## 6.6 Keys

- Provider keys live in a secret manager, never in the database or in the browser. The admin screen shows only the last four characters.
- Envelope encryption: a master key wraps one data key per tenant.
- Signing keys overlap during rotation, with up to three active.

## 6.7 Before production

- [ ] Counsel: gambling, sanctions, biometrics, recording, transfers
- [ ] Data Protection Impact Assessment signed
- [ ] Written use approval from every provider
- [ ] Data processing agreements
- [ ] Independent penetration test, including tenant isolation
- [ ] Liveness and face-match test on authorised data, by demographic group
- [ ] Restore drill and key-loss drill
- [ ] Breach procedure with named owners
- [ ] Human-only alternative staffed
