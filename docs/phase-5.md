# Phase 5: Documents, faces and declarations

24 December 2026 · DEV-423

## Done

- **Our own engine** (`apps/engine`) reads documents, checks movements, compares faces and listens to declarations. It has no way to the internet and keeps nothing.
- **Taking photos:** the page says what is wrong with the light, the sharpness or the hand, and takes the first photo by itself.
- **Reading the document:** printed Persian, Arabic and Latin text and the machine-readable lines, with check digits. The user sees what was read and corrects it. The reviewer sees both, with the source and how certain it is.
- **Movements:** the server chooses three at random, one after the other. Each is valid for 25 seconds. Ten pictures show whether it was done, and whether it is still the same person.
- **Signs of a photo, a screen or a mask:** a warning to the reviewer. It never confirms anything.
- **Faces:** the document with the photo of the face, that photo with the movements, and with the declaration.
- **Declaration on video:** the user's name, the platform, "this is my own account" and a new six-digit code each time. The code must be right. The name and the sentence may be unclear; then a person listens. Lips that do not move are reported.
- **The sentence is never written by a language model.** The API fills the approved text, and the AI officer reads it out word for word. It says "your full name" in place of the name, so the name does not reach the voice provider.
- **Settings** for the platform, each workflow and each case. Required at first, also for WingoBingo.
- **Another way at every camera step.** A person takes over, and nobody is rejected for it.
- **Failures:** the engine is asked again. Then the step goes to a person. Nothing is rejected automatically.
- **The reviewer** sees every result with its number, engine, version and limits, and the sentence beside what was heard.

## Decided differently from the plan

| Wish | Now | Why |
|---|---|---|
| OpenBiometrics | Our own service with OpenCV, AuraFace and MediaPipe | In our test OpenBiometrics took every stranger for the same person (0.82 to 0.95 at a limit of 0.40). Approved by the owner |
| ElevenLabs for declarations | Our own server at first, ElevenLabs by choice | A declaration holds a name and a voice. The administrator must name the written permission |
| Proof that nothing is a deepfake | Not possible with open software | It needs a commercial engine, see below. The place for it is ready: `apps/api/src/adapters/engines.ts` |

## Measured

On public data, not on identity documents and not on our users. These numbers do not replace the test with your own data.

| What | Result |
|---|---|
| Strangers taken for one person (LFW, 1,100 pairs) | None. The highest score was 0.28, the limit is 0.40. None in 1,100 still allows a true rate of up to about 0.3% |
| Photos from different pairs, all compared with each other (LFW, about 4.8 million comparisons) | 0.0347% above 0.40, about 1,700. Some may show the same person, who can be in several pairs; this was not checked |
| One person taken for two (LFW, 1,100 pairs) | 0.55% |
| One person, sent to a reviewer | 5.55% are below the limit for "same" |
| Wrong words in Persian (FLEURS, 12 recordings, 276 words) | 9.1% with the Persian model, 19.6% with the general one |
| Time to write down 15 seconds of Persian | 8 seconds on a desktop |
| Memory with both speech models | 3.3 GB |

## Known limits

1. **A good forgery can pass.** The movements and the warning stop simple attempts. They do not stop a deepfake or a virtual camera, and nobody has tested them independently. Before the engine may decide anything alone, a commercial one is needed. Candidates: Oz Forensics, FaceTec, Veridas, Innovatrics. Ask each for the laboratory's letter on its **web** version.
2. **Not measured:** error rates on real documents and authorised people. README, "Error rates".
3. **Not tried:** the image of the engine was not built, because the development machine has no Docker. No real phone was used. Recording on iPhones, and the microphone during a call there, need a test.
4. Printed Iranian cards were only tested with made-up examples. Old, worn or handwritten documents will be read badly. The user then types.
5. Security features of a document, such as holograms, are not checked.
6. ElevenLabs was not tried with a real key.
7. The first photo is taken when the picture is steady, bright and sharp, even if no document is in it. The server then asks for another one.
8. The first declaration in each language after a start takes some seconds longer, because the speech model is loaded then.
9. The engine works on two requests at a time. How many users one server can serve was not measured.

## Security notes

- The engine is only in the inner network and needs a token. Its log holds kinds of errors, never content.
- Every model is fetched from a fixed version and must have the checksum of the tested file.
- onnxruntime reports its use to Microsoft unless told not to. That is switched off, and the engine could not reach the internet anyway.
- The words of a declaration are encrypted like the files, and are deleted with the video.
- A declaration goes to ElevenLabs only when three things are true: the platform chose it, the permission is named, and this user was told before agreeing.
- While the user is filmed, the officer hears nothing and is silent. Otherwise its voice could speak the code into the recording.
- The code is taken out of what the language model sees.
- Reviewers play the user's file as it was sent. The browser is told its fixed type and may not guess another.

## Database

One migration, `20261225090000_identity_checks`: four new tables, new columns, and a new version of the standard workflow for every platform. It changes and deletes no existing row. Open cases keep the workflow they began with.

**The previous version of the service does not know the new steps,** so it cannot run cases made after this update. Make a backup first (`./infra/backup.sh /path/to/folder`). Going back means restoring it as in the README, "Operation"; everything after the backup is lost.

## Before real users

Everything listed for Phases 2 to 4 · error rates with authorised data · a decision on a commercial engine · a lawyer's approval of the four sentences, the consent text and the days · faces and voices in the DPIA · a test on iPhone and Android.
