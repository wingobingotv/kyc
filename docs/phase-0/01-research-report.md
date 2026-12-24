# 1. Research report

Checked on 24 December 2026. DEV-417.

Every claim carries one of three labels:

- **[C] Confirmed**: read in the linked source or in source code.
- **[A] Assumed**: our inference or planning figure.
- **[T] Needs a test or a written answer**: cannot be settled by reading.

Nothing here has been tested with real users, real documents or real voices. No provider account was used.

## 1.1 Findings that change the plan

1. **The spec's preferred voice provider prohibits this customer.** ElevenLabs' Prohibited Use Policy of 9 October 2026 bans "Operating or facilitating real-money gambling" [C]. It also requires prior written agreement for government ID numbers, bans using voice or biometric data to identify a person, and lists Iran as restricted. OpenAI's policy also lists real-money gambling as prohibited, with case-by-case exceptions possible [C]. The existing presenter service already uses ElevenLabs voices and an OpenAI speech model, so the same question applies to it today.
2. **A regulatory date falls before a full build.** Curaçao's AML regulations require compliance by **1 February 2027** [C, from trade press; the regulation text itself has not been read].
3. **The spec has no sanctions or PEP screening and no address collection.** The published WingoBingo KYC policy already promises both, and the Curaçao rules require them at account opening. Owner decision: these are handled elsewhere and are out of scope here.
4. **No vendor was confirmed to verify the Iranian national ID card.** Plan for our own OCR plus mandatory human review.
5. **The biometric engine is a commercial purchase.** The well-known open face models are not licensed for commercial use, and every credible self-hosted engine is priced by quote.

## 1.2 Provider terms against gambling and Iran (items 13, 14)

| Provider | Gambling | Iran | Retention and privacy | Source |
|---|---|---|---|---|
| ElevenLabs | **Prohibited**: "Operating or facilitating real-money gambling" [C] | Restricted country [C] | Zero retention is enterprise only [C] | [policy](https://elevenlabs.io/use-policy), [countries](https://elevenlabs.io/docs/help-center/legal/do-you-restrict-access-to-the-service-and-platform-for-any-specific-countries) |
| OpenAI | **Prohibited**, exceptions case by case [C] | Not a supported country [C] | Not reviewed | [policy](https://openai.com/policies/usage-policies/) |
| Google Gemini / Cloud | Not named in the text we read [C] | Not on the Gemini API country list [C] | Needs legally required consent for biometrics and human supervision of high-impact decisions; not for services likely to be used by under-18s [C] | [use policy](https://policies.google.com/terms/generative-ai/use-policy), [AUP](https://cloud.google.com/terms/aup), [regions](https://ai.google.dev/gemini-api/docs/available-regions) |
| Microsoft Azure AI | Not named in the text we read [C] | Online services unavailable [C] | Human oversight required; Face Verify is Limited Access [C] | [code of conduct](https://learn.microsoft.com/en-us/legal/ai-code-of-conduct) |
| HeyGen LiveAvatar | Bars *promoting* online gambling [C]; whether KYC for an operator counts is [T] | [T] | LITE mode: "We do not retain any session data" [C] | [moderation](https://www.heygen.com/moderation-policy), [FAQ](https://help.heygen.com/en/articles/12758866-liveavatar-faq) |
| Anam | Bars *promoting or advertising* gambling [C] | Sanctions warranties in the terms [C] | Zero retention and data residency on Enterprise [C] | [AUP](https://anam.ai/acceptable-use-policy) |
| bitHuman | No gambling ban in the text we read [C]; financial services may need prior written approval [T] | Export control applies [C] | Self-hosted: no audio or video goes to the vendor when we supply speech and LLM [C] | [AUP](https://www.bithuman.ai/legal/acceptable-use), [self-hosting](https://docs.bithuman.ai/deploy/self-hosted) |
| Alibaba Model Studio | **Not checked** [T] | **Not checked** [T] | Avoided if Qwen is self-hosted | none |

"Not named" is not permission. Each chosen provider needs a written answer that describes the real use: identity checks for a licensed gambling operator, with Persian-speaking users.

**Sanctions.** A US general licence covers some communications services to Iran, including user authentication, but does not clearly cover real-money gambling ([31 CFR 560.540](https://www.ecfr.gov/current/title-31/section-560.540)). UN sanctions returned on 28 September 2025 and the EU restored its measures ([Gibson Dunn](https://www.gibsondunn.com/snap-decision-renewed-global-iran-sanctions-and-increased-risks-for-business/)). This needs counsel. The owner has stated that no players are located in Iran (24 December 2026); the platform should still refuse sessions from there.

## 1.3 Regulation

**Curaçao** ([iGaming Times](https://igaming-times.com/news/regulatory/curacao-gaming-authority-aml-regulations-february-2027)) [C as reported]:

| Moment | Duty |
|---|---|
| Account opening | Name, address, date of birth; sanctions and PEP screening |
| Deposits plus withdrawals reach XCG 4,000 cumulative (wagers, winnings and bonuses excluded) | Full customer due diligence |
| Trigger reached by a deposit | Stop further deposits and withdrawals; play may continue |
| Trigger reached by a withdrawal | Freeze the account |
| Information not received in 30 days | End the relationship |
| Records | Keep at least 5 years |

WingoBingo's published policy uses a **EUR 2,000** threshold, asks for documents **by email**, and says pending withdrawals are cancelled after 3 days. Legal needs to reconcile it with the regulation and with this product, in all four languages.

**EU AI Act.** Biometric verification used only to confirm a claimed identity is outside the Annex III high-risk list. People must be told they are talking to an AI; that duty has applied since 2 August 2026 ([Article 50](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-50)) [C].

**GDPR.** Biometric identification data is special-category data. A Data Protection Impact Assessment is needed before production, and consent must have a real alternative: a human-only route with no biometrics [A, for counsel to confirm].

## 1.4 Speech (items 1, 2, 3)

**ElevenLabs** ([models](https://elevenlabs.io/docs/overview/models), [prices](https://elevenlabs.io/pricing/api)) [C]:

| ID | Use | Price | Persian |
|---|---|---|---|
| `eleven_v4_turbo` | Realtime TTS, about 100 ms | $0.04 / 1k chars | Used for Persian in the presenter service today; not confirmed in the docs' language list [T] |
| `eleven_v4` | Quality TTS | $0.08 / 1k chars | [T] |
| `eleven_v3_conversational` | Realtime TTS, 165–280 ms depending on the page | $0.04 / 1k chars | v3 lists Persian |
| `eleven_flash_v2_5`, `eleven_multilingual_v2` | n/a | n/a | **Not listed; do not use** |
| `scribe_v3_live` | Realtime STT | $0.22 / h, key terms +$0.05 / h | [T] |
| `scribe_v3` | Batch STT | $0.20 / h | [T] |

**Alternatives:**

| Option | Status | Note |
|---|---|---|
| Azure `fa-IR-DilaraNeural`, `fa-IR-FaridNeural`, `fa-IR-Dilara:DragonLatestNeural` | [C] exists | TTS $15 / 1M chars (HD $22), realtime STT $1 / h ([prices](https://azure.microsoft.com/en-us/pricing/details/speech/)) |
| MOSS-TTS-Realtime | Apache-2.0, streaming, lists Persian [C] | A community adapter's author says the base model's Persian is not recognisable; the adapter's licence is unconfirmed [T] |
| Chatterbox-Persian-Expressive | MIT [C] | Upstream project retired in August 2026 |
| Qwen3-TTS / Fish Speech | Rejected | No Persian / non-commercial licence |

**There is no evidence-based "best Persian voice" yet.** No published Persian benchmark we would rely on was found. The Phase 2 gate is a blind listening test:

- 30 officer lines including names, digits, dates and the declaration, scored by at least five native speakers.
- For STT: word error rate, plus **exact digit-string accuracy**, on consented recordings that include accents and noise.
- An explicit check for Dari word forms. The presenter service already had this fault (DEV-398, DEV-399) and fixed it with prompt rules and script normalisation, which this project should reuse.

**Working choice:** Azure fa-IR as the primary path, because no gambling ban was found. ElevenLabs only with written approval.

## 1.5 LiveKit Agents and Egress (items 4, 5)

- `livekit-agents` 1.9.7, server 1.14.1, Egress 1.16.0. All are Apache-2.0 and active [C].
- The ElevenLabs plugin source supports `eleven_v4_turbo` and `scribe_v3_live`, though its docs page shows older models. LiveKit Inference dropped ElevenLabs on 31 August 2026, so a direct key is needed [C].
- The LiveAvatar plugin is Python only and always uses LITE mode [C].
- **Privacy gap found in the plugin source.** The token it gives the avatar vendor contains only `room_join` and the room name. It does not switch off subscribing, so by default the vendor's participant could receive the user's camera and microphone [C]. Our adapter must issue its own token with subscribing disabled, and a test must prove it.
- Egress: use `StartEgress`; the older per-source calls are deprecated. It supports separate audio channels per participant and single-track passthrough [C] ([docs](https://docs.livekit.io/transport/media/ingress-egress/egress/)).
- Self-hosted Egress needs Redis shared with LiveKit and at least 4 CPU and 4 GB per instance; a room composite uses 2–6 CPUs [C] ([docs](https://docs.livekit.io/transport/self-hosting/egress/)).

## 1.6 Avatars (items 6, 7, 25)

| Provider | Price per minute | Media leaves our servers? | Note |
|---|---|---|---|
| bitHuman self-hosted | about $0.02 [C] | No [C] | No GPU needed according to its docs; quality is [T] |
| LiveAvatar LITE | about $0.079–0.09 [C] | Officer audio only, once subscribing is disabled [A] | 20 or 60 min session cap by plan; 5 min idle timeout; already known to the team ([prices](https://www.liveavatar.com/pricing), [events](https://docs.liveavatar.com/docs/lite-mode/events)) |
| Anam | $0.12–0.14, Enterprise from $0.04 [C] | Officer audio | Python and Node plugins ([prices](https://anam.ai/pricing)) |
| Azure avatar | $0.50 [C] | Officer audio | Too expensive |
| Tavus | about $0.26–0.37 [C] | Yes | Also expensive ([prices](https://www.tavus.io/pricing)) |
| MuseTalk, self-hosted | GPU cost only | No | MIT code; the licence of the training data behind the weights needs review [T] |

**Working choice:** compare bitHuman self-hosted with LiveAvatar LITE in Phase 3. Use LITE, not FULL: in FULL mode the vendor runs the conversation, which breaks the rule that our workflow engine is in charge. FULL also has no Persian language code.

## 1.7 Language model (items 8, 9)

| Model | Price per 1M tokens in / out | Hosting |
|---|---|---|
| `qwen4-35b-a3b` | $0.06 / $0.36 hosted | Apache-2.0, text, image and video; can be self-hosted ([page](https://www.alibabacloud.com/help/en/model-studio/qwen4-35b-a3b)) |
| `gemini-3.5-flash-lite` | $0.30 / $2.50 | Hosted |
| `gemini-3.8-flash` | $0.75 / $3.75, then $1.50 / $7.50 from 1 January 2027 | Hosted |
| `gemini-4-hydrogen` | $1.50 / $7.50 | Hosted |
| `gemini-4-neon` | $3 / $15 | Hosted |

Gemini prices: [pricing page](https://ai.google.dev/gemini-api/docs/pricing). All [C].

- Qwen3-VL, named in the spec, has been superseded by Qwen3.5 and then Qwen4.
- **Self-hosting:** Qwen4-35B-A3B in FP8 needs 39.7 GB of GPU memory for weights plus 20.5 GB of host RAM [C] ([vLLM recipe](https://recipes.vllm.ai/Qwen/Qwen4-35B-A3B)). With context for several calls, plan on an 80 GB-class GPU [A].
- **Hosted is cheaper at low volume. Self-hosted is better for privacy.** The deciding factor is where ID images may legally be sent.
- The conversation does not need ID images. The model gets step names and results, not documents, so the choice affects much less personal data.

**Working choice:** build behind an adapter and start with a hosted model for synthetic data. Choose the production model after a Persian tool-calling test and the legal answer.

## 1.8 Documents and Iranian ID (items 10, 11)

- PaddleOCR 3.8.0 is Apache-2.0 and active. `arabic_PP-OCRv5_mobile_rec` covers Persian and reports 81.27% on its own Arabic dataset, too low to trust an ID number unaided. PaddleOCR-VL also covers Persian; PP-OCRv6 does not list it [C] ([repo](https://github.com/PaddlePaddle/PaddleOCR)).
- **Iranian national card:** Veriff supports the passport only, and Sumsub's electronic-signature list shows the passport only [C]. A 2019 Regula list shows Iranian card templates with mostly no text reading. Regula's current library is [T].
- Checks we can run ourselves: the national number's check digit, Persian digit normalisation, Solar Hijri dates, front/back consistency, and the passport's machine-readable zone.
- A valid check digit proves the number is well formed. It does **not** prove the card is real.

**Working choice:** passports get MRZ reading plus a document engine. Iranian cards get our OCR, the user confirming each field, and **mandatory human review**.

## 1.9 Biometrics (items 12, 13)

| Engine | Position |
|---|---|
| InsightFace public models | **Not usable**: non-commercial without a paid licence [C] ([licensing](https://www.insightface.ai/solutions/face-recognition-licensing)) |
| Silent-Face-Anti-Spoofing | Apache-2.0, last push October 2023; not credible against current deepfakes [A] |
| openbiometrics | MIT, 14 stars; no production evidence [C] |
| MediaPipe | Apache-2.0; guidance and head-pose tracking only, never a liveness verdict |
| FaceTec | Runs on our servers, no biometric data to the vendor, iBeta level 1 and 2, injection testing [C]; quote |
| Veridas | CEN/TS 18099 High certificate, November 2026 [C]; quote |
| Regula Face | iBeta level 1 and 2 [C]; quote |
| Oz Forensics, BioID | Self-hosting offered; quote |
| Azure Face | Limited Access approval needed |

**Working choice:** ask FaceTec, Veridas and Regula for quotes together. Regula may cover documents and faces under one contract. The engine must run on our servers, detect injected and virtual-camera video, and accept the gambling and Persian-user facts in writing.

Until one is contracted, the adapter returns `NOT_CONFIGURED` and the case goes to a human. It never returns a simulated pass outside the test tenant.

## 1.10 Storage and platform choices

| Topic | Finding | Choice |
|---|---|---|
| Object storage | MinIO community is archived (last push 24 April 2026) [C] | SeaweedFS (Apache-2.0, active) if self-hosted, or Amazon S3 |
| ORM | Prisma 8.0.1 came out on 22 December 2026 and removes `schema.prisma` and `migrate dev` [C] | Prisma 7.10.1, supported to 22 June 2028 |
| API docs | `hapi-swagger` was last published in December 2024 [C] | Write OpenAPI first and validate against it |
| KYC frameworks | Ballerine is archived [C]; FaceOnLive's IDV-Agent declares no licence [C] | Build our own core |

## 1.11 Cost per verification (items 23–26)

**Assumptions [A]:** 8-minute session, officer speaking 45% of the time (3,600 characters), 40 turns at 6,000 input and 120 output tokens, 12 images, 3,000 report tokens, 1.5 Mbps recording. ElevenLabs' own rule of thumb of 1,000 characters per minute is used for all voices.

| Item | Per session | Per minute |
|---|---|---|
| ElevenLabs TTS + live STT | $0.180 | $0.023 |
| Azure TTS + STT | $0.187 | $0.023 |
| Gemini 3.5 Flash-Lite | $0.096 | $0.012 |
| Qwen4 hosted | $0.018 | $0.002 |
| Gemini 3.8 Flash at the 2027 price | $0.438 | $0.055 |
| Avatar: bitHuman self-hosted | $0.16 | $0.02 |
| Avatar: LiveAvatar LITE, Essential | $0.72 | $0.09 |
| Avatar: Anam Growth | $0.96 | $0.12 |
| Avatar: Tavus, upper price | $2.96 | $0.37 |

| Combination (Flash-Lite as the model) | Voice only | With avatar |
|---|---|---|
| ElevenLabs + LiveAvatar LITE | $0.28 | $1.00 |
| Azure + bitHuman self-hosted | $0.28 | $0.44 |

**Recording:** about 90 MB per composite, so 1,000 sessions a month add 90 GB. Kept for five years, that settles at about 5.4 TB, or double with a second copy. Separate tracks add to this.

**Not included, because no reliable price was found or no quote exists:** biometric and document engines (likely the largest item), sanctions screening data, LiveKit and Egress servers, storage rates, GPU rental, email and human reviewer time. These totals are therefore AI running costs, **not** the full cost of a verification.

## 1.12 Known limitations (item 27)

- No liveness system stops every deepfake or injected video. The product must never claim that it does.
- A browser cannot reliably detect a virtual camera. A native SDK is stronger.
- An authentic-looking Iranian card cannot be confirmed without an authoritative source.
- Persian OCR, STT and TTS quality is unmeasured for this use.
- Mobile Safari suspends camera and microphone when the user switches app, so resuming is a core function, not an edge case [A].
- Face-match accuracy across demographics is unknown until an engine is tested on authorised data.
