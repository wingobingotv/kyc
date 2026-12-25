# Phase 2: AI voice officer

24 December 2026 · DEV-419

> Since DEV-431 the assistant leads the verification and opens each step's interface itself. What is different from this page is in [phase-3.md](phase-3.md), "the officer conducts the verification".

## Done

- **A voice call beside the steps.** After the privacy step a user may talk to an AI assistant in Persian, Arabic, English or French. It says what to do, answers questions and notices by itself when a step is finished or a photo was refused.
- **The call never carries the process.** The steps stay on the screen and work without it. If the call fails, ends or never starts, the user is at the same step. A new call continues there.
- **Natural conversation:** the user can interrupt; the assistant uses spoken Persian of Iran with the same rules as the live avatar service; captions show what it says.
- **It says first that it is an AI** and that nothing is recorded. This text is fixed and cannot be interrupted.
- **Second provider:** speech and language services can be doubled. The next one takes over when one fails.
- **Off by default,** for each platform and each case.

## What the assistant can do

| Tool | Effect |
|---|---|
| `get_current_step` | Reads which step is open and what helps |
| `explain` | Reads an approved text on one of eight topics |
| `request_human_support` | Leaves a request for the reviewers |
| `end_call` | Ends the call |

There is no tool that finishes, skips, repeats or judges a step. So it makes no difference what a user says to the model. A test uses every tool with every argument at every step and compares the whole case before and after.

## What leaves our servers

| To | What |
|---|---|
| Speech provider | The user's voice during the call; the assistant's sentences |
| Language model provider | What the user said, as text, and the open step. Numbers of six digits and more are removed first |
| Google's STUN servers | The user's network address, when the browser looks for a route. This is LiveKit's default |

**Since 25 December 2026 (DEV-432)** this table holds only for a platform that has switched off "Knows the details of the document". Where it is on, which it is at first, the language model provider also gets the name, date of birth, document number and expiry date that were read from the document or confirmed by the user, and numbers are not removed; the speech provider gets them when the assistant says them. See `docs/phase-3.md`. Pictures, scores and reasons of reviewers are never sent, on any setting.

Not sent: names, document data, pictures, typed details, scores, reasons of reviewers. The camera never enters the call; the user's ticket allows only the microphone. We store no sound and no text of a call, only its start, end, reason and the tools used.

## Different from the Phase 0 plan

| Plan | Now | Why |
|---|---|---|
| Tools `open_camera`, `request_retry` and others | Four tools | The screen does this itself. A tool that is not there cannot be misused |
| The page tells the assistant what happened | The assistant asks our API every 1.5 s | The page is under the user's control, the database is not |
| Redis | Not yet | One media server does not need it. It comes with recording (Phase 4) |
| ElevenLabs first | Azure first, ElevenLabs ready | ElevenLabs forbids real-money gambling without written permission |
| Voice settings on the reviewers' site | A file, `voices.toml` | The settings pages belong to Phase 6 |

## Known limits

1. **No real call has been made yet.** The development machine has no Docker, media server or keys. Tested there: the API, the assistant with a scripted model, and the page with a scripted room.
2. **Not measured:** delay of the answers, recognition of Persian speech, quality of the voices. Native speakers have to judge the voice. That is the acceptance test of this phase, and it is open.
3. Photographing during a call is untested on iPhones. Some versions of Safari may pause the microphone when the camera opens.
4. Networks that allow only port 443 cannot connect. They continue on the screen. A TURN server would solve it.
5. The removal of numbers is a safety net. Numbers spoken as larger words ("twelve hundred…") are not recognised. The speech provider hears everything.
6. Limits: 20 minutes per call, 10 calls per case in 24 hours. The server's capacity for simultaneous calls has not been measured.
7. An update ends running calls. The user continues on the screen or calls again.

## Security notes

- The assistant's credential is made for one call. It opens four addresses, reaches no other case, and dies with the call or the user's session. Those addresses do not answer requests that come through nginx.
- The assistant's container has no access to the database, the files or the keys of the API.
- The media server makes no rooms by itself, so an old ticket cannot reopen a closed room.
- Ports 54208 and 54209 are open to the internet. Media on them is encrypted (DTLS-SRTP).
- A request made because of pressure is visible only to reviewers. The list of used tools does not show the kind.
- `pillow` 13.0.0, a dependency of the agent framework, has an open advisory (CVE-2026-137940) without a corrected version: a crash in image arithmetic. The assistant opens no pictures.
- ElevenLabs is asked not to store speech. It does that only for enterprise contracts.

## Before real users

Written permission of every provider · data processing agreements, and the call in the DPIA · a lawyer's approval of the call's consent text · the listening test in all four languages · an iPhone and an old Android with camera and call together · a test with several calls at once.
