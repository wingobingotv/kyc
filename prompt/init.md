MASTER IMPLEMENTATION PROMPT

WingoBingo — Independent Generative AI KYC Platform

1. Your Role

Act as a senior software architect, principal full-stack engineer, AI engineer, computer vision engineer, cybersecurity engineer, DevOps engineer, and senior UI/UX designer.

Your responsibility is to research, architect, design, implement, test, document, and prepare for production deployment a completely independent, enterprise-grade, Generative AI-powered identity verification platform.

Do not build a simple KYC document upload form.

We are building an intelligent digital identity verification department powered by AI, where a virtual verification officer can communicate with users through real-time voice and video calls, observe their camera feed, understand their responses, guide them through identity verification, record the session when authorized, analyze the collected evidence, and prepare professional verification reports for human administrators.

The system must be modular, secure, configurable, commercially usable, scalable, multilingual, and independently deployable.

⸻

PART I — PRODUCT DEFINITION

2. What Exactly Are We Building?

Imagine that a company employs a professional identity verification officer.

When a customer’s identity needs to be verified, the officer calls the customer, speaks with them, asks them to show their identity documents, checks their face, asks them to perform specific movements, records a verbal declaration, and prepares a report.

We want to reproduce this experience using Generative AI and specialized identity verification technologies.

The virtual officer must be capable of:

* Seeing the customer through their camera.
* Hearing the customer through their microphone.
* Understanding spoken language.
* Speaking naturally.
* Appearing as a realistic digital human during video calls.
* Understanding the current verification process.
* Giving personalized instructions.
* Asking relevant questions.
* Responding to unexpected situations.
* Checking whether the customer has followed instructions.
* Invoking specialized verification engines.
* Recording authorized verification sessions.
* Preparing structured reports.
* Escalating uncertain cases to human administrators.

The AI must behave naturally, like a professional employee, while clearly identifying itself as an AI-powered verification officer.

It must not pretend to be a real human.

The platform’s first customer will be WingoBingo.

However, the platform should be designed so that other companies can integrate with it through an independent API in the future.

⸻

3. Complete Project Independence

This is a non-negotiable requirement.

Create a completely separate project.

Do not implement this system as an internal module inside the existing WingoBingo backend.

The new project must have:

* Independent Git repository.
* Independent frontend.
* Independent backend.
* Independent AI workers.
* Independent database.
* Independent object storage.
* Independent authentication infrastructure.
* Independent API.
* Independent configuration.
* Independent environment variables.
* Independent Docker configuration.
* Independent deployment lifecycle.
* Independent monitoring.
* Independent logging.
* Independent automated testing.
* Independent documentation.
* Independent version management.

The KYC service must never directly access or modify the WingoBingo database.

Communication must take place exclusively through authenticated APIs and signed webhooks.

The KYC service must be independently deployable, restartable, upgradeable, and scalable without restarting or redeploying WingoBingo.

Do not modify existing WingoBingo repositories during the initial standalone development phase.

⸻

4. Production Domains

Use the following exact production domain architecture.

User-facing application

https://kyc.wingobingo.tv

This domain hosts the independent KYC application, including:

* Verification landing pages.
* User authentication handoff.
* Verification sessions.
* AI voice calls.
* AI video calls.
* Document capture.
* Liveness verification.
* Video declarations.
* Verification progress.
* Verification status.

Independent API

https://api.kyc.wingobingo.tv

All external integrations must use this domain.

The versioned API base URL should be:

https://api.kyc.wingobingo.tv/v1/

Existing WingoBingo platform

https://wingobingo.tv

The existing platform remains responsible for:

* User accounts.
* Authentication.
* Games.
* Wallets.
* Payments.
* Deposits.
* Withdrawals.
* Business policies.
* Account restrictions.

The KYC platform must not directly control financial transactions or user balances.

⸻

PART II — TECHNOLOGY STACK

5. Preferred Application Technology Stack

Use the following preferred architecture unless technical research identifies a significant reason to change a component.

Core Backend

* Node.js.
* TypeScript.
* Hapi.js.
* REST API.
* OpenAPI / Swagger.

AI Services

* Python.
* FastAPI.
* LiveKit Agents.
* Modular AI provider adapters.
* Dedicated computer vision workers.
* Dedicated biometric processing workers where necessary.

Frontend

* Next.js.
* React.
* TypeScript.
* Tailwind CSS.
* LiveKit React Components.
* Responsive mobile-first design.
* Internationalization and RTL support.

Database

* PostgreSQL.
* Prisma ORM.
* Version-controlled database migrations.

Background Processing

* RabbitMQ for durable asynchronous jobs and events.
* Redis for caching, distributed coordination, rate limiting, and temporary session state.

Avoid using multiple competing queue systems unnecessarily.

Private Object Storage

* MinIO for self-hosted S3-compatible storage, subject to commercial licensing review.
* Amazon S3 or another compatible private storage provider as an alternative.

Infrastructure

* Docker.
* Docker Compose.
* Nginx.
* TLS.
* Prometheus.
* Grafana.
* OpenTelemetry.

Use production-supported versions and pin dependency versions.

⸻

6. Mandatory External Technology Research

Before implementing AI functionality, research the following projects and services.

Do not recreate existing, proven technologies from scratch.

LiveKit Agents

Repository:

https://github.com/livekit/agents

Purpose:

* Real-time AI agent orchestration.
* Voice conversations.
* Audio streaming.
* Video streaming.
* Voice activity detection.
* Interruption handling.
* AI provider integrations.
* Tool calling.

LiveKit Server

Repository:

https://github.com/livekit/livekit

Purpose:

* WebRTC communication.
* Real-time audio and video rooms.
* User and AI participant management.
* Secure media transport.
* Network adaptation.

LiveKit Egress

Repository:

https://github.com/livekit/egress

Purpose:

* Full-session recording.
* Audio recording.
* Video recording.
* Composite room recording.
* Individual participant or track recording.
* Exporting recordings to private object storage.

ElevenLabs

Official documentation:

https://elevenlabs.io/docs

Purpose:

* Natural AI voice generation.
* Real-time Text-to-Speech.
* Real-time Speech-to-Text.
* Final transcription of recorded declarations.
* Multilingual voice interaction.

ElevenLabs is the preferred speech provider.

HeyGen LiveAvatar

Official website:

https://www.liveavatar.com/

Purpose:

* Realistic real-time human avatar.
* Lip synchronization.
* Facial animation.
* Interactive video calls.
* AI-generated digital human presentation.

Evaluate its LITE or equivalent externally controlled avatar mode.

The avatar provider should render the digital human while our own infrastructure controls the conversation and voice.

Anam AI

Official website:

https://anam.ai/

Purpose:

* Alternative real-time interactive avatar provider.

Evaluate compatibility with our independently controlled LLM, ElevenLabs voice, and LiveKit infrastructure.

Tavus

Official website:

https://www.tavus.io/

Purpose:

* Alternative real-time digital human and conversational video technology.

Evaluate only if it provides meaningful advantages.

Qwen3-VL

Repository:

https://github.com/QwenLM/Qwen3-VL

Purpose:

* Multimodal Generative AI.
* Visual understanding.
* Conversational reasoning.
* Contextual decision support.
* Structured outputs.
* AI report generation.

Evaluate the latest commercially suitable Qwen multimodal models rather than assuming a specific model version is permanently optimal.

vLLM

Repository:

https://github.com/vllm-project/vllm

Purpose:

* Self-hosted LLM inference.
* Model serving.
* GPU utilization optimization.
* OpenAI-compatible inference APIs.

PaddleOCR

Repository:

https://github.com/PaddlePaddle/PaddleOCR

Purpose:

* Identity document OCR.
* Document understanding.
* Structured information extraction.
* Multilingual text recognition.

Evaluate PaddleOCR-VL and other suitable document intelligence models.

MediaPipe

Repository:

https://github.com/google-ai-edge/mediapipe

Purpose:

* Facial landmark detection.
* Head movement tracking.
* Facial positioning.
* Blink detection.
* Real-time visual guidance.

MediaPipe is not a complete biometric liveness verification engine.

OpenCV

Repository:

https://github.com/opencv/opencv

Purpose:

* Image preprocessing.
* Document detection.
* Blur detection.
* Glare assessment.
* Image quality analysis.
* Perspective correction.
* Camera frame processing.

FFmpeg

Repository:

https://github.com/FFmpeg/FFmpeg

Purpose:

* Audio processing.
* Video processing.
* Media validation.
* Recording conversion.
* Thumbnail generation.
* Evidence preparation.

Biometric Verification Engines

Research commercially suitable and actively maintained biometric projects, including OpenBiometrics if its current implementation, repository, and licensing can be verified.

Evaluate:

* Face matching.
* Active liveness.
* Passive liveness.
* Presentation attack detection.
* Replay detection.
* Digital injection detection.
* Deepfake resistance.

Do not assume any open-source biometric project is production-ready.

A commercial biometric provider may be necessary if available open-source engines cannot satisfy security and accuracy requirements.

Additional Research Candidates

* Whisper.
* WhisperLiveKit.
* Pipecat.
* Ballerine.
* FaceOnLive IDV-Agent.
* Other actively maintained identity verification projects.

These are research candidates, not mandatory dependencies.

For every project, verify:

* Official repository.
* Current maintenance status.
* License.
* Model weight license.
* Commercial usage rights.
* Security history.
* Documentation.
* Production readiness.
* Hardware requirements.
* Accuracy.
* Persian language support.
* Integration complexity.
* Operational costs.

Do not install every candidate.

Select the smallest reliable combination that satisfies the requirements.

⸻

PART III — AI ARCHITECTURE

7. AI Architecture Overview

The AI architecture must separate the following responsibilities:

1. Conversational intelligence.
2. Speech recognition.
3. Speech generation.
4. Avatar rendering.
5. Real-time communication.
6. Document intelligence.
7. Computer vision.
8. Biometric verification.
9. Deterministic workflow management.
10. Evidence analysis.
11. Report generation.

The system must not rely on one large language model to perform every task.

The proposed architecture is:

User Camera and Microphone
            |
            v
     LiveKit WebRTC Room
            |
            v
      LiveKit AI Agent
            |
    +-------+--------+
    |                |
    v                v
Speech-to-Text    Vision Processing
    |                |
    +-------+--------+
            |
            v
   Multimodal Generative AI
            |
            v
     Authorized Tool Layer
            |
    +-------+--------+
    |       |        |
 Document  Face    Liveness
 Engine    Match    Engine
    |       |        |
    +-------+--------+
            |
            v
 Deterministic KYC Workflow
            |
            v
     AI Response Generation
            |
            v
       ElevenLabs TTS
            |
    +-------+--------+
    |                |
    v                v
 Voice Output    Avatar Rendering
    |                |
    +-------+--------+
            |
            v
          User

LiveKit Egress records the authorized media tracks independently.

The AI must not be responsible for recording integrity or final verification state.

⸻

8. Multimodal Generative AI Brain

The preferred initial model family is Qwen multimodal models, including Qwen3-VL or its currently supported successor.

Evaluate:

* Self-hosted Qwen.
* Hosted Qwen APIs.
* Google Gemini.
* OpenAI multimodal models.
* Other suitable production-supported models.

The AI model must support:

* Natural conversation.
* Persian, English, and Arabic.
* Contextual reasoning.
* Visual understanding.
* Structured outputs.
* Tool calling.
* Conversation context.
* Evidence-based analysis.
* Professional report generation.

Use provider adapters so the model can be changed without rewriting the application.

Define an interface similar to:

interface AIModelProvider {
  generateResponse(input: ConversationInput): Promise<AIResponse>;
  analyzeImage(input: ImageAnalysisInput): Promise<ImageAnalysisResult>;
  generateReport(input: ReportInput): Promise<VerificationReport>;
  invokeTools(input: ToolCallingInput): Promise<ToolCallingResult>;
}

The exact interface may be refined during implementation.

Do not hardcode a single AI provider throughout the codebase.

⸻

9. ElevenLabs Speech Architecture

ElevenLabs is the preferred provider for both speech generation and speech recognition.

Before implementation, consult the latest official documentation and verify the actual available models and API identifiers.

Do not assume previously discussed model names or version numbers exist.

Text-to-Speech

Select the latest production-supported ElevenLabs model that provides the best combination of:

* Natural Iranian Persian pronunciation.
* Low latency.
* Streaming output.
* Conversational quality.
* Stable voice identity.
* Appropriate pricing.

Evaluate the latest high-quality model and the latest low-latency conversational model.

Speech-to-Text

Use the latest production-supported ElevenLabs Scribe model suitable for real-time transcription.

Use a separate final transcription pass for recorded declarations when necessary.

The transcription engine must recognize:

* Iranian names.
* Family names.
* Persian numbers.
* Dates.
* Identification numbers.
* Verification codes.
* English brand names.
* Mixed Persian and English speech.

Persian Voice Quality

This is a critical requirement.

The AI must speak Iranian Persian, preferably with a natural standard Tehran accent.

It must not default to Dari.

Its voice must sound like a professional, calm, friendly, and experienced verification officer.

Test with native Iranian Persian speakers.

Voice Configuration

Allow authorized administrators to configure:

* TTS provider.
* TTS model.
* STT provider.
* STT model.
* Voice ID.
* Language.
* Speaking speed.
* Supported stability settings.
* Interruption behavior.
* Fallback provider.
* Maximum session duration.

Create separate voice profiles for different languages.

Use only appropriately licensed voices.

Never clone a real person’s voice without valid authorization.

⸻

10. AI Video Avatar

The AI verification officer must optionally appear as a realistic digital human.

This is not a prerecorded video.

It must be a real-time interactive avatar.

The avatar must:

* Speak the audio generated by ElevenLabs.
* Synchronize lip movements with the generated audio.
* Display natural facial expressions.
* Maintain a professional appearance.
* Respond in real time.
* Support interruption handling.
* Remain synchronized with the conversation.

The preferred initial provider is HeyGen LiveAvatar in LITE or equivalent externally controlled mode, subject to technical validation.

Evaluate Anam AI and Tavus as alternatives.

Our system must retain control of:

* The AI model.
* Conversation logic.
* Voice generation.
* Verification workflow.
* Tool calling.
* User data.
* Verification evidence.
* Recording.
* Final reports.

The avatar provider should only receive the minimum information required to render the avatar.

Do not send user identity documents, biometric evidence, or camera streams to the avatar provider unless technically necessary, explicitly authorized, and legally justified.

Prefer an architecture where the avatar provider receives only the AI-generated speech required for avatar animation.

Create an independent avatar provider interface.

interface AvatarProvider {
  startSession(config: AvatarConfig): Promise<AvatarSession>;
  publishSpeech(audio: AudioStream): Promise<void>;
  interrupt(): Promise<void>;
  stopSession(): Promise<void>;
  getSessionStatus(): Promise<AvatarSessionStatus>;
}

Adapt the interface to actual provider capabilities.

⸻

11. Configurable Call Modes

The system must support three call modes.

Mode A — Voice Call

The AI officer communicates using natural speech.

The user sees:

* AI assistant indicator.
* Animated audio waveform.
* Conversation instructions.
* Verification progress.
* Camera preview when required.

The AI officer does not appear as a human avatar.

The user’s camera can still be activated for document capture and biometric verification.

Mode B — Video Call

The AI officer appears as a realistic digital human.

The user experiences something similar to a professional video call.

The screen displays:

* AI officer video.
* User camera preview.
* Microphone controls.
* Camera controls.
* Connection quality.
* Recording indicator when applicable.
* Current verification instructions.
* Verification progress.

The AI officer sees authorized user camera frames, hears the user, and responds naturally.

Mode C — Hybrid Call

The session can start in voice mode and switch to video mode, or start in video mode and fall back to voice mode.

The administrator must be able to configure:

* Default call mode.
* Allowed call modes.
* Whether the user may change modes.
* Whether automatic fallback is allowed.
* Network quality thresholds.
* Maximum avatar usage duration.
* Maximum session cost.

Switching modes must not restart the verification session or lose completed verification steps.

The user must not be able to disable their camera during a mandatory visual verification step and still complete that step.

⸻

12. Natural AI Conversation

The AI officer must not behave like a scripted chatbot.

It should behave like a professional verification employee.

For example:

AI:

“Hello, welcome to WingoBingo identity verification. My name is Sara, and I am your AI verification assistant. I will guide you through the process.”

User:

“What do I need to do?”

AI:

“Please prepare your identity card. We will first verify your document and then complete a short facial verification.”

If the user holds the document incorrectly:

“Please move the card slightly closer to the camera. The identification number is not clearly visible.”

If the document is blurry:

“Please hold the card steady for a moment.”

If the user interrupts:

The AI must stop speaking, listen, understand the question, and respond appropriately.

If the user asks an unrelated question:

The AI should politely redirect the conversation to identity verification.

The AI should be capable of understanding contextual information, but it must never invent verification results.

All security-related findings must come from actual verification tools.

⸻

13. AI Tool Calling

Implement a restricted tool layer for the AI officer.

Example tools:

get_verification_context
get_current_workflow_step
get_document_capture_status
analyze_document_quality
request_document_capture
extract_document_information
validate_document_fields
start_liveness_challenge
get_liveness_result
get_face_matching_result
generate_declaration
start_declaration_recording
validate_declaration
request_step_retry
get_connection_quality
request_human_assistance
submit_verification_case

Every tool must have:

* Strict input schema.
* Strict output schema.
* Authentication.
* Authorization.
* Session scope.
* Timeout.
* Error handling.
* Audit logging.

The AI must never receive unrestricted database access or arbitrary administrative capabilities.

Treat user speech, document text, OCR output, and visual content as untrusted input.

Protect the AI against prompt injection.

The AI must not be able to approve a case, modify account balances, change security thresholds, or bypass required verification steps.

⸻

PART IV — COMPLETE USER JOURNEY

14. Manual KYC Request

An administrator opens the user’s profile in the existing WingoBingo administration panel.

The administrator selects:

Request KYC Verification

A configuration dialog appears.

The administrator can select:

* Verification reason.
* Verification workflow.
* Required documents.
* Required verification steps.
* Voice, video, or hybrid call.
* AI officer profile.
* Verification deadline.
* Account restriction policy.
* Mandatory login redirection.
* Email notification.
* In-app notification.
* Priority.
* Internal notes.

After confirmation:

1. WingoBingo backend calls the independent KYC API.
2. The KYC service creates a verification case.
3. The KYC service returns the case identifier.
4. WingoBingo records the verification requirement.
5. WingoBingo applies the configured account policy.
6. The authorized notification system sends the verification email.
7. The user can begin the verification process.

Prevent accidental duplicate active cases.

⸻

15. Automatic KYC Requests

Implement a configurable rules engine.

Administrators must be able to define automatic conditions without modifying source code.

Example conditions:

* Potentially related accounts detected.
* Suspicious withdrawal.
* Unusual financial activity.
* Identity inconsistency.
* Suspicious device signals.
* Suspicious network signals.
* Risk score above a configurable threshold.
* Withdrawal amount above a configurable threshold.
* Expired previous verification.
* Manual investigation flag.

Support:

* AND conditions.
* OR conditions.
* Nested condition groups.
* Configurable thresholds.
* Rule priorities.
* Rule versioning.
* Cooldown periods.
* Duplicate prevention.
* Rule execution history.
* Dry-run testing.
* Configurable actions.

Example:

IF
    withdrawal.amount >= configured_threshold
AND
    user.verification_level < required_level
THEN
    create_verification_case
    notify_user
    apply_configured_restriction
    require_kyc_after_login

Risk signals must trigger verification or human investigation.

They must not automatically establish that the user has committed fraud.

WingoBingo sends relevant risk events to the KYC service through authenticated APIs.

The KYC service must not query the WingoBingo database.

⸻

16. Email Invitation

When a verification case is created, the user receives a branded email.

The email should include:

* WingoBingo branding.
* Explanation of the verification requirement.
* Verification deadline, if applicable.
* Estimated process description.
* Secure verification button.
* Support information.
* Relevant privacy information.

Example link:

https://kyc.wingobingo.tv/verify/{opaque-token}

The token must be:

* Cryptographically secure.
* Expiring.
* Revocable.
* Associated with the correct tenant.
* Associated with the correct user.
* Associated with the correct verification case.

Possession of the email link must not be sufficient to access sensitive evidence or impersonate the user.

Support configurable reminder emails.

Prevent duplicate notification delivery.

⸻

17. Mandatory Redirection After Login

This is a critical requirement.

The user must not be able to avoid KYC simply by ignoring the email.

Whenever the user logs into WingoBingo, the WingoBingo backend must check the user’s current verification requirement.

If mandatory verification is required, the user must be redirected to:

https://kyc.wingobingo.tv

The existing verification case must be initialized or resumed securely.

If the user is already logged in when a mandatory verification requirement is created, the existing session must also receive the updated restriction.

The user must not bypass mandatory KYC by:

* Closing a modal.
* Refreshing the page.
* Changing the URL.
* Opening another browser.
* Using another device.
* Calling restricted APIs directly.

Restrictions must be enforced by the WingoBingo backend.

Frontend redirection is only the user experience layer.

Appropriate access to support, account information, privacy rights, and dispute procedures must remain available.

⸻

18. Cross-Domain Authentication

The user-facing KYC application and WingoBingo are separate applications.

Implement secure authentication handoff using an appropriate architecture such as:

* OpenID Connect.
* OAuth 2.0 authorization code flow with PKCE.
* Short-lived signed authentication assertions.
* Secure one-time token exchange.

Recommended flow:

1. User is authenticated on WingoBingo.
2. WingoBingo backend requests a short-lived KYC authorization grant.
3. The user is redirected to the KYC application.
4. The KYC application exchanges the grant securely.
5. The KYC service validates the tenant, user, case, audience, issuer, expiration, and nonce.
6. A restricted KYC session is created.
7. The user begins or resumes verification.

Do not place long-lived authentication tokens in URLs.

Do not use unrestricted cross-subdomain cookies.

Use secure, HttpOnly cookies where appropriate.

Implement strict redirect allowlists and replay protection.

⸻

19. Account Restriction Policies

Support configurable policies.

Examples:

* Notification only.
* Verification required before withdrawal.
* Restricted financial activities.
* Restricted gameplay.
* Mandatory verification before normal platform access.

The KYC service provides verification state and policy-related events.

WingoBingo remains responsible for enforcing its business policies.

The KYC service must never directly:

* Change wallet balances.
* Confiscate funds.
* Cancel financial obligations.
* Modify game results.
* Execute withdrawals.
* Block accounts independently of authorized external platform policy.

All restrictions must comply with applicable regulations and contractual obligations.

⸻

PART V — VERIFICATION PROCESS

20. Welcome and Preparation

When the user enters the KYC application, display a professional welcome screen.

Explain:

* Why verification is required.
* What documents are needed.
* What the process involves.
* That an AI assistant will guide the user.
* Whether the session will be recorded.
* How personal information will be processed.
* Available support and alternative procedures.

Request camera and microphone permissions when necessary.

Perform initial checks:

* Camera availability.
* Microphone availability.
* Browser compatibility.
* Network quality.
* Audio playback.
* Basic lighting conditions.

Do not show successful hardware checks before actually performing them.

⸻

21. Identity Document Selection

Allow the user to select:

* Country.
* Document type.

Initially support appropriately validated workflows for:

* Iranian national identity cards.
* Passports.
* Residence permits.
* Other supported national identity documents.

Document requirements must be configurable by tenant, country, and workflow.

Do not require the back of a document when the document type does not have a relevant back side.

⸻

22. Live Document Capture

The user must be guided through document capture using their camera.

The AI officer should explain each step naturally.

The application should display:

* Document framing overlay.
* Positioning instructions.
* Image quality indicator.
* Capture progress.
* Retry instructions.

Implement:

* Document detection.
* Blur detection.
* Glare detection.
* Cropping detection.
* Lighting assessment.
* Orientation detection.
* Perspective correction.
* Automatic capture when appropriate.
* Controlled manual capture alternatives.

Capture:

* Front side.
* Back side when required.
* Additional document pages when required.

Use OpenCV and appropriate computer vision tools for lightweight real-time quality checks.

Use PaddleOCR or another validated document intelligence engine for extraction.

Use the multimodal LLM only when contextual interpretation adds meaningful value.

⸻

23. Document Intelligence

Extract relevant fields:

* Full legal name.
* Date of birth.
* Document number.
* Expiration date.
* Document type.
* Nationality when necessary.
* Other required fields.

Support Persian and Arabic scripts.

Normalize Persian and Arabic numerals.

Preserve original extracted values alongside normalized values.

Handle date systems correctly, including the Persian calendar where applicable.

The AI may help interpret extracted information, but it must not fabricate missing fields.

Perform:

* Field consistency checks.
* Document expiration checks.
* Configurable age eligibility checks.
* Document quality checks.
* Tampering indicator analysis.
* Authenticity checks using validated methods.

OCR success does not establish document authenticity.

Where authenticity cannot be reliably determined, require human review.

⸻

24. Active Liveness Verification

The AI officer must guide the user through randomized live challenges.

Examples:

* Turn your head to the right.
* Turn your head to the left.
* Look upward.
* Blink when instructed.
* Follow an on-screen target.

Challenges must be generated by the backend.

Each challenge must contain:

* Unique challenge identifier.
* Session identifier.
* Expected action.
* Creation timestamp.
* Expiration timestamp.
* Validation criteria.
* Validation result.

The sequence must be unpredictable.

Use MediaPipe or an equivalent facial landmark engine for movement tracking.

Do not treat successful head movement alone as proof of liveness.

⸻

25. Passive Liveness and Anti-Spoofing

Implement a specialized liveness provider adapter.

Evaluate resistance against:

* Printed photographs.
* Photographs displayed on screens.
* Prerecorded video.
* Replay attacks.
* Synthetic facial imagery.
* Face manipulation.
* Deepfake video.
* Digital injection.
* Virtual camera risks.

Use commercially suitable, independently evaluated engines wherever possible.

Evaluate relevant biometric standards and testing methodologies, including applicable presentation attack detection standards.

Do not claim complete spoofing protection.

Document known limitations.

Cases with inconclusive or suspicious results must be escalated for review.

⸻

26. Facial Identity Matching

Compare the user’s live facial capture with the photograph extracted from the submitted identity document.

Use a specialized biometric verification engine.

Return:

* Similarity measurement.
* Image quality indicators.
* Engine version.
* Model version.
* Configured threshold version.
* Verification result.
* Uncertainty indicators.
* Supporting evidence references.

The Generative AI model must not invent facial similarity scores.

Evaluate false acceptance and false rejection rates.

Evaluate demographic performance.

Thresholds must be calibrated using appropriate authorized test data.

Potential duplicate identity detection may be implemented only after a separate legal and privacy assessment.

Never perform cross-tenant biometric identification by default.

⸻

27. Dynamic Video Declaration

After the required identity and biometric verification steps, the user must complete a live video declaration.

Generate a unique declaration containing:

* Full legal name.
* Platform name.
* Unique random verification code.
* Confirmation of personal account ownership or use.

Example:

“I, [Full Legal Name], confirm that I am the owner and personal user of this WingoBingo account. My verification code is [Random Code].”

Persian example:

«من، [نام و نام خانوادگی]، تأیید می‌کنم که مالک و استفاده‌کننده شخصی این حساب کاربری در وینگو بینگو هستم. کد احراز هویت من [کد تصادفی] است.»

The AI officer must:

1. Explain the declaration.
2. Display the declaration.
3. Read it aloud if necessary.
4. Ask the user to repeat it.
5. Record the user’s live audio and video.
6. Transcribe the declaration.
7. Validate the verification code.
8. Validate the semantic completeness of the statement.
9. Request a retry if necessary.

Use ElevenLabs speech recognition for live and final transcription where validated.

The declaration must be associated with the current verification session.

Do not accept an unrelated prerecorded video as a live declaration.

Provide accessible alternatives where required.

Do not include waivers of user rights in the declaration.

⸻

PART VI — FULL SESSION RECORDING

28. Recording Architecture

The platform must support configurable recording of the complete verification session.

Use LiveKit Egress as the preferred recording infrastructure.

Support:

* Full composite video recording.
* Full audio recording.
* User camera recording.
* User microphone recording.
* AI-generated audio recording.
* AI avatar video recording.
* Individual participant recording.
* Individual media track recording.
* Dedicated video declaration recording.

Recording must be controlled by the backend.

The browser must not be solely responsible for preserving the official recording.

Evaluate actual LiveKit Egress capabilities and select the correct recording modes.

Do not assume every combination is supported without testing.

⸻

29. Recording Modes

Full Video Recording

Record the complete authorized video conversation.

The recording should include:

* User video.
* AI avatar video.
* User audio.
* AI audio.
* Relevant verification presentation elements where supported.

Full Audio Recording

Record both sides of the conversation.

This mode must work even when the AI avatar is disabled.

Individual Track Recording

Allow authorized configurations to preserve selected tracks separately.

This can support:

* Higher-quality user evidence.
* Independent audio analysis.
* Easier transcription.
* Investigation.
* Verification engine processing.

Avoid retaining redundant recordings unless justified.

Evidence-Only Recording

Record only the required evidence segments, such as:

* Liveness challenge.
* Document capture.
* Video declaration.

This must remain available as a privacy-preserving alternative to full-session recording.

⸻

30. Recording Configuration

Administrators must be able to configure:

* Recording enabled or disabled.
* Full video recording.
* Full audio recording.
* Individual track recording.
* Declaration recording.
* Transcript generation.
* AI summary generation.
* Recording quality.
* Maximum duration.
* Retention period.
* Recording access permissions.

The configuration must be subject to tenant policy and legal requirements.

Recording must not start before the required notice and authorization conditions are satisfied.

Display a visible recording indicator whenever recording is active.

If recording is mandatory for a workflow and the user cannot complete it, provide an appropriate alternative or human review path.

⸻

31. Recording Reliability

Implement:

* Recording lifecycle management.
* Recording start confirmation.
* Recording stop confirmation.
* Recording failure detection.
* Egress event processing.
* Recording job tracking.
* Private storage upload.
* File integrity verification.
* Recording duration validation.
* Media metadata extraction.
* Retry handling.
* Recovery from interrupted calls.

If recording fails, do not pretend that recording succeeded.

Do not automatically reject the user.

If mandatory evidence is missing, request the necessary segment again or escalate the case.

Store recordings using private encrypted object storage.

Generate cryptographic hashes for evidence integrity.

Never expose recordings through permanent public URLs.

⸻

32. Full Conversation Transcription

Generate a transcript of the authorized recorded conversation.

The transcript should include:

* Speaker identification.
* Start timestamp.
* End timestamp.
* Original language.
* Transcribed text.
* Available confidence information.
* Relevant verification step.

Example:

{
  "speaker": "user",
  "start_ms": 12500,
  "end_ms": 18300,
  "language": "fa",
  "text": "بله، کارت ملی خودم را آماده کرده‌ام."
}

Where possible, identify the AI officer’s statements directly from the actual generated text and audio events.

Do not unnecessarily retranscribe known AI-generated speech if accurate timing information is available.

Use final transcription for important user declarations.

Preserve uncertainty when speech recognition is inconclusive.

⸻

33. Synchronized Recording and Transcript Viewer

Build an authorized administrator interface containing:

* Video player.
* Audio player.
* Conversation transcript.
* Verification timeline.
* Evidence markers.
* AI observations.
* Verification engine results.
* Administrator notes.

When an administrator clicks a transcript sentence, the player should seek to the corresponding timestamp.

When the administrator clicks a verification event, the player should seek to the relevant evidence segment.

Example timeline:

00:00 — Verification started
00:18 — AI introduction completed
00:42 — Document front captured
01:15 — Document back captured
01:48 — Liveness challenge started
02:10 — Head movement challenge completed
02:35 — Facial comparison completed
03:05 — Video declaration started
03:24 — Declaration completed
03:40 — Verification submitted

These are illustrative timestamps, not required session durations.

All displayed events must originate from actual recorded workflow events.

⸻

PART VII — WORKFLOW AND BUSINESS LOGIC

34. Deterministic Workflow Engine

The AI controls the conversational experience.

The backend controls the verification requirements.

Implement a versioned workflow engine.

Each workflow defines:

* Required steps.
* Optional steps.
* Step order.
* Dependencies.
* Retry limits.
* Completion requirements.
* Allowed transitions.
* Timeout policies.
* Escalation policies.
* Evidence requirements.
* Resubmission rules.

Example workflow:

WELCOME
  -> DEVICE_CHECK
  -> DOCUMENT_SELECTION
  -> DOCUMENT_FRONT
  -> DOCUMENT_BACK
  -> DOCUMENT_ANALYSIS
  -> ACTIVE_LIVENESS
  -> PASSIVE_LIVENESS
  -> FACE_MATCHING
  -> VIDEO_DECLARATION
  -> EVIDENCE_VALIDATION
  -> SUBMITTED
  -> UNDER_REVIEW

The AI must not be able to skip mandatory steps.

Each verification case must retain its assigned workflow version.

⸻

35. Verification Status Lifecycle

Implement a strict case state machine.

Suggested statuses:

* REQUIRED
* INVITED
* IN_PROGRESS
* SUBMITTED
* PROCESSING
* UNDER_REVIEW
* RESUBMISSION_REQUIRED
* APPROVED
* REJECTED
* EXPIRED
* CANCELLED
* TECHNICAL_ERROR

NOT_REQUIRED may be represented as an external user verification requirement state rather than a case status.

Separate:

* Verification case status.
* Individual step status.
* Session status.
* Recording status.
* Notification status.
* Processing job status.
* External account restriction status.

Define and test every permitted transition.

Use database transactions and appropriate concurrency controls.

Prevent duplicate submissions and conflicting administrator decisions.

⸻

36. Partial Resubmission

Administrators must be able to request specific steps again.

Examples:

* Recapture the back of the identity card.
* Repeat the video declaration.
* Repeat liveness verification.
* Submit a different supported identity document.

The user must not unnecessarily repeat successfully completed steps.

However, the workflow engine must invalidate dependent steps when a changed document or other evidence makes previous results unreliable.

Preserve previous evidence versions according to applicable retention policies.

Maintain a complete audit trail.

⸻

PART VIII — AI REPORTING

37. Structured Verification Report

After verification, generate a professional report.

The report must include:

Case Summary

* Case ID.
* Tenant ID.
* External user ID.
* Verification reason.
* Workflow version.
* Submission timestamp.
* Completion status.

Document Analysis

* Document type.
* Extracted identity information.
* Document quality.
* Consistency checks.
* Authenticity assessment.
* Missing information.
* Uncertain findings.

Biometric Analysis

* Active liveness results.
* Passive liveness results.
* Face matching results.
* Engine measurements.
* Engine versions.
* Uncertainty indicators.

Declaration Analysis

* Recording availability.
* Transcript.
* Verification code result.
* Statement completeness.
* Relevant inconsistencies.

Conversation Analysis

* Relevant verification events.
* Unanswered required questions.
* Technical interruptions.
* Repeated verification attempts.
* Evidence-backed inconsistencies.

Do not infer deception from nervousness, accent, facial expressions, or subjective behavioral characteristics.

Recording Summary

* Recording status.
* Recording duration.
* Available media tracks.
* Transcript availability.
* Evidence references.

AI Recommendation

Possible recommendations:

* Ready for administrator review.
* Additional evidence required.
* Technical verification inconclusive.
* Potential fraud indicators detected.
* Manual investigation recommended.

The AI must clearly distinguish:

* Verified facts.
* Specialized engine outputs.
* AI interpretations.
* Uncertain findings.
* Administrator decisions.

Do not invent confidence scores or evidence.

Every important finding must reference actual supporting evidence.

The AI recommendation is not a final compliance decision.

⸻

PART IX — ADMINISTRATION

38. KYC Administration Dashboard

Provide a dedicated KYC Management section that can be integrated into the existing WingoBingo administration panel.

Display:

* Total cases.
* Pending requests.
* Active sessions.
* Submitted cases.
* Under-review cases.
* Approved cases.
* Rejected cases.
* Expired cases.
* Resubmission requests.
* Technical failures.
* Average completion time.
* Completion rate.
* Voice call usage.
* Video call usage.
* Recording failures.
* AI provider usage.
* Estimated cost per verification.
* Total operational costs.

Support filtering by:

* Date.
* Status.
* Tenant.
* Country.
* Verification reason.
* Priority.
* Assigned reviewer.
* Workflow.
* Call mode.

⸻

39. Verification Case Details

The administrator must be able to inspect:

* User reference.
* Case information.
* Verification reason.
* Workflow progress.
* Submitted documents.
* Facial evidence.
* Liveness results.
* Video declaration.
* Complete authorized session recording.
* Audio recording.
* Transcript.
* AI report.
* Timeline.
* Notification history.
* Administrator notes.
* Audit history.

Authorized administrators can:

* Approve.
* Reject.
* Request partial resubmission.
* Extend deadline.
* Cancel.
* Assign reviewer.
* Escalate.
* Add internal notes.

Require appropriate authorization and record the reason for significant decisions.

Sensitive evidence access must be individually logged.

⸻

40. AI Officer Management

Create an AI Officer Management section.

Administrators should be able to create multiple AI officer profiles.

Each profile may contain:

* Officer name.
* AI disclosure label.
* Supported languages.
* Default language.
* Voice provider.
* Voice model.
* Voice ID.
* Avatar provider.
* Avatar ID.
* Avatar appearance.
* Background configuration.
* Personality instructions.
* Speaking style.
* Speaking speed.
* Default call mode.
* Maximum session duration.
* Maximum session cost.
* Allowed tools.
* Supported workflows.

Example profiles:

Sara

* Iranian Persian.
* Professional female voice.
* Female digital avatar.
* Calm and friendly communication.
* Video call enabled.

Daniel

* English.
* Professional male voice.
* Male digital avatar.
* Voice and video modes enabled.

Layla

* Arabic.
* Professional female voice.
* Arabic digital avatar.
* Voice and video modes enabled.

These are configurable fictional AI officer profiles.

Do not present them as real employees.

⸻

41. AI Provider Management

Provide a centralized configuration interface for:

Generative AI

* Provider.
* Model.
* API configuration.
* Maximum token budget.
* Context limits.
* Structured output configuration.
* Tool calling.
* Timeout.
* Fallback policy.

Speech

* ElevenLabs TTS model.
* ElevenLabs STT model.
* Voice IDs.
* Language profiles.
* Streaming settings.
* Fallback policy.

Avatar

* Avatar provider.
* Avatar ID.
* Avatar mode.
* Rendering configuration.
* Quality settings.
* Maximum usage duration.

Biometric Engines

* Liveness provider.
* Face matching provider.
* Document verification provider.
* Threshold configuration.
* Retry policy.
* Manual review requirements.

Secrets must be stored securely.

Do not return raw provider API keys to frontend clients.

Sensitive configuration changes must be audited.

⸻

42. Cost Management

Track operational costs per verification case.

Include:

* LLM input tokens.
* LLM output tokens.
* Image analysis usage.
* Speech generation usage.
* Speech recognition usage.
* Avatar rendering duration.
* LiveKit usage.
* Recording usage.
* Storage usage.
* Biometric provider usage.
* GPU usage where applicable.

Provide:

* Estimated cost.
* Actual reported cost when available.
* Provider breakdown.
* Daily totals.
* Monthly totals.
* Cost alerts.
* Tenant usage limits.

Allow authorized administrators to configure cost budgets.

If a cost limit is reached, preserve the verification state and provide a safe continuation or human review path.

Do not skip mandatory security steps to reduce costs.

⸻

PART X — API AND EXTERNAL INTEGRATION

43. API Architecture

Base URL:

https://api.kyc.wingobingo.tv/v1/

Implement a documented REST API.

The following endpoints are illustrative and should be refined during detailed API design.

Verification Cases

POST   /verification-cases
GET    /verification-cases
GET    /verification-cases/{caseId}
GET    /verification-cases/{caseId}/status
GET    /verification-cases/{caseId}/report
POST   /verification-cases/{caseId}/approve
POST   /verification-cases/{caseId}/reject
POST   /verification-cases/{caseId}/resubmission
POST   /verification-cases/{caseId}/cancel
POST   /verification-cases/{caseId}/extend

Verification Sessions

POST   /verification-sessions
POST   /verification-sessions/exchange-token
GET    /verification-sessions/{sessionId}
POST   /verification-sessions/{sessionId}/resume
POST   /verification-sessions/{sessionId}/revoke

External Users

GET /external-users/{externalUserId}/verification-status
GET /external-users/{externalUserId}/active-verification-case

Risk Events and Rules

POST   /risk-events
GET    /rules
POST   /rules
PATCH  /rules/{ruleId}
POST   /rules/{ruleId}/test

Evidence

GET  /verification-cases/{caseId}/evidence
POST /evidence/{evidenceId}/access-token

Recordings

GET  /verification-cases/{caseId}/recordings
GET  /recordings/{recordingId}/metadata
POST /recordings/{recordingId}/access-token
GET  /recordings/{recordingId}/transcript

AI Configuration

GET   /ai-officers
POST  /ai-officers
PATCH /ai-officers/{officerId}
GET   /ai-providers
PATCH /ai-providers/{providerId}

Audit

GET /verification-cases/{caseId}/audit-events

Implement:

* Scoped authentication.
* Authorization.
* Tenant isolation.
* API versioning.
* Idempotency.
* Request validation.
* Rate limiting.
* Pagination.
* Consistent error responses.
* Request correlation identifiers.
* OpenAPI documentation.

⸻

44. Example Verification Request

{
  "external_user_id": "user_10482",
  "reason_code": "SUSPICIOUS_ACCOUNT_ACTIVITY",
  "workflow_id": "standard_identity_verification",
  "language": "fa-IR",
  "call_mode": "video",
  "ai_officer_id": "persian_officer_01",
  "required_steps": [
    "DOCUMENT_FRONT",
    "DOCUMENT_BACK",
    "ACTIVE_LIVENESS",
    "PASSIVE_LIVENESS",
    "FACE_MATCHING",
    "VIDEO_DECLARATION"
  ],
  "recording_policy_id": "authorized_full_session",
  "notification_policy": {
    "send_email": true,
    "send_in_app_notification": true
  },
  "external_account_policy": {
    "mandatory_verification": true,
    "redirect_after_login": true,
    "restriction_level": "RESTRICTED_ACCESS"
  }
}

The tenant must be derived from authenticated credentials rather than trusting an arbitrary tenant identifier supplied by the client.

The exact request schema must be documented and validated.

⸻

45. Webhook Architecture

Support signed webhook events.

Examples:

verification.required
verification.invited
verification.started
verification.submitted
verification.processing
verification.under_review
verification.resubmission_required
verification.approved
verification.rejected
verification.expired
verification.cancelled
verification.technical_error
recording.completed
recording.failed
report.generated

Every event should contain:

* Unique event ID.
* Event type.
* Tenant reference.
* External user reference.
* Case ID.
* Current status.
* Event timestamp.
* Event version.

Implement:

* Cryptographic signatures.
* Timestamp validation.
* Replay protection.
* Idempotency.
* Automatic retries.
* Exponential backoff.
* Delivery history.
* Dead-letter handling.
* Manual redelivery.
* Event version reconciliation.

Use a transactional outbox or equivalent reliable event delivery mechanism.

Do not include raw documents, recordings, biometric templates, or unnecessary personal information in webhook payloads.

WingoBingo must verify webhook authenticity before updating local verification state.

Implement periodic reconciliation to recover from missed events.

⸻

PART XI — DATABASE AND STORAGE

46. Suggested Database Entities

Design normalized database entities for:

* Tenant.
* TenantConfiguration.
* ExternalUserReference.
* VerificationCase.
* VerificationSession.
* VerificationWorkflow.
* WorkflowVersion.
* VerificationStep.
* StepAttempt.
* VerificationEvidence.
* IdentityDocument.
* ExtractedDocumentField.
* LivenessChallenge.
* BiometricResult.
* VideoDeclaration.
* Recording.
* RecordingTrack.
* Transcript.
* TranscriptSegment.
* VerificationTimelineEvent.
* AIReport.
* AIReportVersion.
* AIOfficerProfile.
* AIProviderConfiguration.
* RiskEvent.
* VerificationRule.
* RuleExecution.
* Notification.
* WebhookEndpoint.
* WebhookDelivery.
* Administrator.
* AdministratorRole.
* AdministratorNote.
* AuditEvent.
* UsageRecord.
* CostRecord.
* RetentionPolicy.

Use appropriate relationships, indexes, constraints, and transactional boundaries.

Do not store raw video files or large document images directly in PostgreSQL.

Store media in private object storage.

Store only required metadata and protected object references in the database.

Provide an entity relationship diagram before implementation.

⸻

47. Object Storage Architecture

Organize storage using opaque identifiers and tenant isolation.

Example logical structure:

tenant/{tenantId}/
  cases/{caseId}/
    documents/
    facial-evidence/
    liveness/
    declarations/
    recordings/
    transcripts/
    reports/

Do not include legal names, email addresses, or identification numbers in object keys.

Implement:

* Private buckets.
* Encryption.
* Access control.
* Short-lived signed access.
* File integrity hashes.
* Retention policies.
* Secure deletion.
* Lifecycle management.
* Backup policies.

Prevent public object listing.

⸻

PART XII — MULTI-TENANT ARCHITECTURE

48. External Platform Support

WingoBingo is the first tenant.

Design the system so additional businesses can integrate later.

Each tenant must have independently configurable:

* Branding.
* API credentials.
* Webhooks.
* Verification workflows.
* Supported countries.
* Supported languages.
* AI officers.
* Voice profiles.
* Avatar profiles.
* Notification templates.
* Recording policies.
* Retention policies.
* Administrator permissions.
* Usage limits.

Strict tenant isolation is mandatory.

One tenant must never access another tenant’s documents, recordings, users, reports, or biometric evidence.

Do not expose public third-party registration or commercial onboarding until the core platform has been validated.

⸻

PART XIII — UI/UX DESIGN

49. User-Facing Design

Create a premium fintech-style identity verification application.

The application must be:

* Modern.
* Professional.
* Trustworthy.
* Responsive.
* Mobile-first.
* Accessible.
* Fast.
* Easy to understand.

Use WingoBingo branding through configurable tenant themes.

Suggested visual direction:

* Dark navy backgrounds.
* Clean typography.
* Subtle turquoise security accents.
* WingoBingo brand accents.
* Clear progress indicators.
* Large touch-friendly controls.
* Minimal visual distractions.

Support light and dark themes where appropriate.

Support:

* Persian RTL.
* Arabic RTL.
* English LTR.
* Mobile Safari.
* Mobile Chrome.
* Desktop browsers.

⸻

50. User-Facing Screens

Design and implement:

1. Verification required.
2. Welcome.
3. Privacy notice.
4. Device preparation.
5. Country selection.
6. Document selection.
7. Voice call interface.
8. Video call interface.
9. Front document capture.
10. Back document capture.
11. Document analysis.
12. Liveness challenges.
13. Facial verification.
14. Video declaration.
15. Processing.
16. Submission confirmation.
17. Under-review status.
18. Partial resubmission.
19. Approved status.
20. Rejected status with appropriate next steps.
21. Expired session.
22. Technical error.
23. Support and alternative verification.

The verification interface should remain consistent throughout the session.

Avoid unnecessary page transitions during a live conversation.

The AI officer and verification controls should be integrated into a continuous experience.

⸻

51. Video Call Layout

The video call interface should resemble a professional customer service video call.

Desktop layout:

* Main AI officer video.
* User camera preview.
* Verification progress panel.
* Current instructions.
* Conversation controls.

Mobile layout:

* AI officer video at the top or in a primary video area.
* User camera preview as picture-in-picture.
* Current verification instruction.
* Progress indicator.
* Microphone control.
* Camera control.
* Speaker control.
* Connection indicator.
* Recording indicator.
* Support or exit control.

During document capture, prioritize the user’s camera and document framing overlay.

The AI officer may remain visible in a smaller window.

During liveness verification, prioritize the user’s facial camera view.

During voice-only mode, replace the avatar with an elegant animated voice visualization.

Do not use a static avatar image and pretend that it is a live video call.

⸻

PART XIV — SECURITY AND PRIVACY

52. Security Requirements

Treat this platform as a high-security identity processing system.

Implement:

* TLS.
* Encryption at rest.
* Secure secret management.
* Role-based access control.
* Least privilege.
* Administrator MFA.
* Tenant isolation.
* Secure session tokens.
* Token expiration.
* Token revocation.
* CSRF protection.
* XSS protection.
* Injection protection.
* Strict CORS.
* Rate limiting.
* File validation.
* Upload restrictions.
* Malware scanning where appropriate.
* Secure audit logs.
* Dependency scanning.
* Container security.
* Backup security.
* Prompt injection protection.
* AI tool authorization.

Never expose sensitive credentials to browsers.

Never store raw identity information in ordinary application logs.

Prepare a comprehensive threat model.

⸻

53. Privacy and Legal Requirements

Before production deployment, evaluate applicable:

* GDPR.
* Biometric data processing requirements.
* Gambling regulations.
* KYC obligations.
* Recording and communications privacy requirements.
* International data transfer restrictions.
* Applicable AI regulations.
* Provider terms of service.

Conduct a Data Protection Impact Assessment where required.

Establish an appropriate legal basis for processing identity information, biometric data, and session recordings.

Provide:

* Clear privacy notices.
* Recording disclosure.
* Data minimization.
* Configurable retention.
* Secure deletion.
* Access history.
* Data subject request procedures.
* Human review.
* Accessible alternative verification.
* Appropriate dispute procedures.

Do not enable full-session recording indiscriminately for every user.

Recording policies must reflect necessity, proportionality, and applicable legal requirements.

Do not use user documents, recordings, or biometric information for AI model training without separate appropriate authorization and a valid legal basis.

Review ElevenLabs, LiveAvatar, LLM providers, biometric providers, and storage providers for:

* Data retention.
* Training usage.
* Data processing agreements.
* Regional availability.
* Supported jurisdictions.
* Permitted business use cases.
* International transfers.

Do not silently transfer sensitive information to unauthorized fallback providers.

⸻

PART XV — RELIABILITY AND PERFORMANCE

54. Session Recovery

The user must be able to resume an interrupted verification session.

Support:

* Browser refresh.
* Temporary internet disconnection.
* Mobile browser interruption.
* AI provider timeout.
* Avatar provider failure.
* Recording failure.
* Device permission changes.

Preserve completed verification steps.

Revalidate security-sensitive steps when necessary.

Do not allow session recovery to bypass mandatory verification.

⸻

55. Provider Failure Handling

If ElevenLabs becomes unavailable:

* Preserve the current verification state.
* Use an authorized fallback provider if configured.
* Otherwise provide a safe retry or alternative procedure.

If the avatar provider becomes unavailable:

* Fall back to voice mode when permitted.
* Preserve the conversation context.
* Preserve completed verification steps.

If the LLM becomes unavailable:

* Pause AI-dependent activities.
* Continue deterministic operations where appropriate.
* Resume safely when available.

If biometric verification becomes unavailable:

* Do not approve the biometric step.
* Preserve evidence.
* Retry or escalate.

If recording becomes unavailable:

* Detect and report the failure.
* Preserve existing recordings.
* Repeat only necessary evidence segments where appropriate.

Technical failures must never automatically establish fraud or identity verification rejection.

⸻

56. Performance and Cost Optimization

Do not continuously send every camera frame to an expensive multimodal model.

Use:

* Lightweight local image quality checks.
* Selective frame sampling.
* Event-driven visual analysis.
* Specialized verification engines.
* Efficient conversation context.
* Streaming audio.
* Model routing.
* Background processing.
* GPU scheduling.
* Configurable token budgets.
* Adaptive video quality.

Keep the conversational experience responsive.

Measure:

* Speech recognition latency.
* LLM response latency.
* Speech generation latency.
* Avatar rendering latency.
* End-to-end conversational latency.
* Recording processing time.
* Document processing time.
* Biometric processing time.

Establish realistic performance targets after benchmarking the selected providers.

⸻

PART XVI — PROJECT STRUCTURE

57. Suggested Repository Structure

Use a maintainable modular repository.

Example:

wingobingo-kyc/
  apps/
    web/
    api/
    admin/
  services/
    ai-agent/
    ai-workers/
    document-processing/
    biometric-processing/
    recording-processing/
  packages/
    shared-types/
    api-contracts/
    workflow-engine/
    provider-adapters/
    security/
    configuration/
    ui-components/
  infrastructure/
    docker/
    nginx/
    livekit/
    monitoring/
    storage/
  database/
    migrations/
    seeds/
  tests/
    unit/
    integration/
    e2e/
    security/
    performance/
  docs/
    architecture/
    api/
    deployment/
    security/
    ai-providers/
    integration/
  docker-compose.yml
  .env.example
  README.md

This is a suggested structure, not a requirement to create unnecessary independent services.

Prefer a modular core with separate processes only where isolation or scaling provides meaningful value.

⸻

PART XVII — TESTING

58. Automated Testing

Implement:

* Unit tests.
* Integration tests.
* API contract tests.
* End-to-end tests.
* Workflow transition tests.
* Security tests.
* Tenant isolation tests.
* Recording tests.
* Webhook tests.
* Provider failure tests.
* Session recovery tests.

Use mocked AI providers for deterministic automated testing.

Use controlled integration tests for real providers.

Do not use production identity documents for unrestricted testing.

⸻

59. AI Quality Testing

Test:

* Natural Iranian Persian pronunciation.
* Dari versus Iranian Persian accent.
* Persian names.
* Persian numbers.
* Persian calendar dates.
* English and Persian mixed speech.
* User interruptions.
* Unexpected questions.
* Poor audio quality.
* Incorrect document positioning.
* Blurry documents.
* Incomplete declarations.
* Incorrect verification codes.
* AI hallucinations.
* Unauthorized tool requests.
* Prompt injection attempts.

The AI must never claim that a verification step succeeded when the corresponding tool has not confirmed it.

⸻

60. Video Avatar Testing

Test:

* Lip synchronization with Persian speech.
* Natural facial animation.
* Voice and video synchronization.
* Interruption handling.
* Connection recovery.
* Avatar provider failures.
* Voice fallback.
* Video-to-voice switching.
* Voice-to-video switching.
* Recording compatibility.
* Mobile browser performance.

Do not approve an avatar provider solely because its demonstration videos look realistic.

Validate actual real-time integration.

⸻

61. Biometric Testing

Evaluate:

* False acceptance rates.
* False rejection rates.
* Image quality sensitivity.
* Demographic performance.
* Presentation attack resistance.
* Replay resistance.
* Digital injection resistance.
* Deepfake resistance.
* Document photo matching.

Document the test methodology and known limitations.

Use appropriate authorized test datasets.

Do not claim certification or compliance that has not been independently established.

⸻

62. Recording Testing

Test:

* Automatic recording start.
* Recording authorization.
* Recording indicators.
* Composite recording.
* Individual track recording.
* Audio recording.
* Avatar recording.
* Interrupted calls.
* Recording failure.
* Storage upload.
* File integrity.
* Transcript synchronization.
* Retention expiration.
* Unauthorized playback attempts.

A recording must not be marked as completed until its availability and integrity have been validated.

⸻

PART XVIII — DEPLOYMENT

63. Independent Infrastructure

Provide complete deployment configuration.

Include:

* Dockerfiles.
* Docker Compose.
* Production environment configuration.
* PostgreSQL.
* RabbitMQ.
* Redis.
* Private object storage.
* LiveKit Server.
* LiveKit Egress.
* AI agent workers.
* AI processing workers.
* Reverse proxy.
* TLS.
* Monitoring.
* Logging.
* Backup.
* Recovery.
* Health checks.
* Readiness checks.

Configure:

kyc.wingobingo.tv
api.kyc.wingobingo.tv

Provide separate development, staging, and production environments.

Do not expose internal databases, queues, workers, or storage management interfaces publicly.

The deployment must not overwrite, restart, or otherwise disrupt existing WingoBingo services.

⸻

PART XIX — IMPLEMENTATION ROADMAP

64. Phase 0 — Research Before Coding

Before writing implementation code, complete a technical research report.

The report must include:

1. Current official ElevenLabs models and API identifiers.
2. Best ElevenLabs model for Iranian Persian TTS.
3. Best ElevenLabs model for real-time Persian STT.
4. LiveKit Agents compatibility.
5. LiveKit Egress recording capabilities.
6. HeyGen LiveAvatar integration capabilities.
7. Anam AI and Tavus comparison.
8. Qwen multimodal model comparison.
9. Hosted versus self-hosted LLM comparison.
10. PaddleOCR and document intelligence evaluation.
11. Iranian identity document support.
12. Biometric engine evaluation.
13. Commercial licensing review.
14. Provider privacy and retention review.
15. Architecture diagrams.
16. Database ERD.
17. API contracts.
18. Webhook contracts.
19. Verification state machine.
20. UI/UX previews.
21. Security threat model.
22. Infrastructure requirements.
23. Estimated cost per verification.
24. Estimated voice call cost per minute.
25. Estimated video avatar cost per minute.
26. Recording and storage cost estimates.
27. Known technical limitations.
28. Proposed implementation milestones.

Use official documentation and current repository information.

Provide actual source links.

Do not invent model names, provider capabilities, benchmark results, prices, or licenses.

Present the research and proposed architecture for approval before committing to major technology choices.

⸻

65. Phase 1 — Standalone Core Platform

Implement:

* Independent backend.
* Independent frontend.
* Database.
* Authentication.
* Tenant isolation.
* Verification cases.
* Verification sessions.
* Workflow engine.
* Evidence management.
* API.
* Webhooks.
* Notifications.

Create a simulated external platform for testing.

Do not modify WingoBingo yet.

⸻

66. Phase 2 — AI Voice Officer

Implement:

* LiveKit Agents.
* ElevenLabs TTS.
* ElevenLabs STT.
* Multimodal LLM.
* Natural Persian conversation.
* Tool calling.
* Interruption handling.
* Voice call interface.

Demonstrate a complete interactive voice session.

⸻

67. Phase 3 — AI Video Officer

Implement:

* Avatar provider adapter.
* Real-time avatar rendering.
* ElevenLabs audio synchronization.
* LiveKit video integration.
* Video call interface.
* Voice mode.
* Video mode.
* Hybrid mode.
* Network fallback.

Demonstrate a complete interactive video conversation.

⸻

68. Phase 4 — Recording and Transcription

Implement:

* LiveKit Egress.
* Full-session recording.
* Audio recording.
* Individual track recording.
* Private storage.
* Recording integrity.
* Conversation transcription.
* Synchronized playback.
* Event timeline.

Demonstrate a recorded AI video verification session with synchronized transcript playback.

⸻

69. Phase 5 — Identity Verification Engines

Implement:

* Document capture.
* OCR.
* Document intelligence.
* Active liveness.
* Passive liveness.
* Face matching.
* Dynamic video declaration.
* Evidence validation.

Demonstrate a complete verification workflow using authorized test data.

⸻

70. Phase 6 — Administration and Automation

Implement:

* KYC dashboard.
* Case management.
* AI officer management.
* AI provider management.
* Automatic rules.
* Recording configuration.
* AI reports.
* Partial resubmission.
* Review decisions.
* Cost management.
* Audit management.

⸻

71. Phase 7 — Security and Production Validation

Complete:

* Security testing.
* Privacy assessment.
* Biometric evaluation.
* Persian voice validation.
* Avatar validation.
* Recording validation.
* Performance testing.
* Failure recovery.
* Deployment testing.

Resolve production-blocking issues.

⸻

72. Phase 8 — WingoBingo Integration

Only after standalone approval:

* Integrate the WingoBingo backend.
* Integrate the existing administration panel.
* Add manual KYC requests.
* Add automatic risk event integration.
* Add email notifications.
* Add mandatory login redirection.
* Add secure authentication handoff.
* Add account restriction enforcement.
* Add signed webhook processing.
* Add reconciliation.
* Perform complete regression testing.

Do not break existing functionality.

⸻

PART XX — FINAL DELIVERABLES

73. Required Deliverables

Deliver:

* Complete source code.
* Independent frontend.
* Independent backend.
* AI voice officer.
* AI video officer.
* Configurable call modes.
* ElevenLabs integration.
* LiveKit integration.
* Avatar provider integration.
* Full-session recording capability.
* Recording playback.
* Conversation transcription.
* Synchronized transcript viewer.
* Document intelligence.
* Liveness verification.
* Face matching.
* Dynamic video declaration.
* Workflow engine.
* Automatic rules engine.
* Case management.
* AI officer management.
* AI provider management.
* AI-generated reports.
* Secure evidence management.
* Multi-tenant architecture.
* Versioned API.
* Signed webhooks.
* OpenAPI documentation.
* Automated tests.
* Docker configuration.
* Deployment documentation.
* Security documentation.
* Privacy documentation.
* Provider licensing evaluation.
* Infrastructure estimates.
* Operational cost estimates.
* Production readiness checklist.

⸻

74. Non-Negotiable Acceptance Criteria

The project is acceptable only when:

1. It operates independently of WingoBingo.
2. It has no direct access to the WingoBingo database.
3. The user application operates at kyc.wingobingo.tv.
4. The API operates at api.kyc.wingobingo.tv.
5. Administrators can manually request verification.
6. Configurable rules can automatically trigger verification.
7. Users receive secure email links.
8. Mandatory KYC users are redirected after login.
9. Backend restrictions cannot be bypassed through frontend navigation.
10. The AI officer speaks natural Iranian Persian using validated ElevenLabs models.
11. The AI officer supports real-time voice calls.
12. The AI officer supports real-time video calls with a realistic digital avatar.
13. Voice, video, and hybrid modes are configurable.
14. The AI can understand authorized user camera input.
15. The AI can respond naturally to user speech.
16. Authorized complete sessions can be recorded.
17. Administrators can replay recordings.
18. Transcripts can be synchronized with recordings.
19. Documents can be captured and analyzed.
20. Specialized liveness verification is integrated.
21. Specialized facial matching is integrated.
22. Dynamic video declarations are supported.
23. Mandatory verification steps cannot be bypassed by the AI.
24. AI reports reference actual evidence.
25. Administrators can request partial resubmission.
26. Verification results are delivered through signed webhooks.
27. Sensitive information is protected throughout its lifecycle.
28. Technical failures do not automatically reject users.
29. Existing WingoBingo functionality remains unaffected.
30. All production-blocking security, licensing, privacy, and technical limitations are explicitly documented.

⸻

FINAL INSTRUCTIONS TO THE IMPLEMENTATION AGENT

Do not start by randomly generating code.

Do not build a basic chatbot.

Do not build a simple document upload form.

Do not use static avatar images as a replacement for real-time video interaction.

Do not simulate biometric verification results and present them as real.

Do not invent provider capabilities.

Do not hardcode unverified AI model identifiers.

Do not implement your own WebRTC infrastructure if LiveKit already satisfies the requirements.

Do not build your own speech generation engine when ElevenLabs satisfies the requirements.

Do not build your own avatar rendering engine if a suitable existing provider satisfies the requirements.

Do not implement biometric security using only facial landmarks or a general-purpose LLM.

Reuse proven technologies.

Keep all providers replaceable.

Keep the business logic under our control.

Keep the verification workflow deterministic.

Keep the conversational experience intelligent and natural.

Keep sensitive evidence private.

Keep the entire project independent.

First, produce the research report, architecture, technology selection, implementation roadmap, database design, API design, security model, and UI/UX previews.

Clearly distinguish confirmed capabilities from assumptions.

Identify all blockers before implementation.

After architecture approval, implement the project phase by phase.

At the end of every phase, provide:

* Completed functionality.
* Source code changes.
* Test results.
* Demonstration instructions.
* Known limitations.
* Remaining tasks.
* Security considerations.
* Updated documentation.

The final objective is to create a genuine, production-grade AI-powered identity verification department as an independent software platform, not merely a KYC feature inside WingoBingo.