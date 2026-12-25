# Phase 3: AI video officer

24 December 2026 · DEV-421

## Done

- **The assistant can have a face.** The voice call of Phase 2 stays as it was; a moving picture joins it and leaves it.
- **Three kinds of call** besides none: `voice`, `video` (a face from the start) and `hybrid` (the user switches). Switching restarts nothing and never touches a step.
- **A call that begins with a face begins with it.** The assistant waits for the picture, up to about 15 seconds, before its first word, and hears nothing until then. If no picture comes, it begins by voice.
- **Voice is always the way back.** When the face fails, never appears, falls silent, stutters on a weak connection or has used up its minutes, the assistant goes on by voice in the same call and repeats what was cut off.
- **Lips and voice** come from the same source: the picture service gets the sound and sends both back together. That works the same with Azure and with ElevenLabs.
- **The user's camera has priority.** While a photo is taken, the assistant is a small picture.
- **No still picture ever stands in for the live one.** Without a face there are moving sound bars.
- **Settings for each platform:** allowed kinds, how hybrid begins, whether voice may take over, patience with a weak network, longest call, longest video.
- **The provider can be changed.** LiveAvatar is one class with three methods. Tests run a second, invented provider through the same code.

## How the face is kept away from the user

LiveKit sends captions to everyone in a room, also to a guest who may not listen. So the provider does not enter the call at all. Each showing gets a new room of its own:

| Guest in the face's room | May send | May receive |
|---|---|---|
| Provider | Picture and sound | Nothing |
| User | Nothing | Picture and sound |
| Assistant | Nothing | Only sees whether the picture is there |

The user's microphone, the captions and the open step exist only in the call's room, for which the provider has no ticket. The provider's ticket is made by our API. The one LiveAvatar's plugin makes, which could also listen, is never sent, and is signed with a random key in case it ever were.

A test puts an invented LiveAvatar service in place of the real one, records everything it receives during a conversation, and finds only the ticket, the assistant's sound and five kinds of signal.

## What leaves our servers, in addition to Phase 2

| To | What |
|---|---|
| LiveAvatar | The assistant's voice, and the address of and ticket for the face's room |

The assistant's voice can contain what the assistant repeats of the user's words. It knows no name, number or document detail.

## What limits the cost

Minutes with video for each call (10 at first), five showings for each call, ten calls for each case in 24 hours. The provider's session is ended when the face goes, when the call ends and when the start fails. If our process dies, LiveAvatar's own limit of five minutes without activity ends it.

At the prices found in Phase 0 a minute costs about $0.08 to $0.09, so a call with ten minutes of video about $0.90.

## Known limits

1. **No real video call has been made.** There is no media server, no LiveAvatar key and no browser session on the development machine. Tested there: the API with real tickets, the assistant with a scripted service over real HTTP and WebSocket, and the page with scripted rooms.
2. **Not verified with LiveAvatar:** its documentation and its own plugin name the fields for the room differently. We use the plugin's names. If the first call fails at once, look there first.
3. **Not measured:** how well the lips fit Persian, how long the face takes to appear, the delay it adds to each answer, and the look of the screen on real phones.
4. bitHuman on our own server, the other candidate of Phase 0, is not built in. It needs a licence and a model file to compare. No sound would leave the server, and it would cost about a quarter.
5. When the face goes in the middle of a sentence, the rest of the sentence is lost for one or two seconds, then said again.
6. The limit of minutes is enforced by the assistant's process, not by the API. The API refuses only a new showing.
7. The same avatar speaks all four languages. Its gender has to fit all four voices.

## Security notes

- The provider's ticket is valid for ten minutes, for one room, and the API closes that room when the face goes.
- The provider's name for the user is `user`. It learns no user id, case or platform name from us.
- The assistant's container holds the LiveAvatar key. The API and the page never see it.
- New addresses `/officer/face` and `/officer/face/ended` follow the rules of the other officer addresses: one call's credential, and no requests through nginx.
- Every showing and hiding is in the audit log with its reason.

## Database

A new table `call_settings` and three columns in `calls`. `tenants.call_modes` is copied and then no longer used; it stays until a later migration so that the previous version can still run.

## Changed on 25 December 2026: three kinds of session (DEV-428)

What is said above about `hybrid` and about switching within one call no longer holds.

- **Chat, voice call and video call are sessions of their own**, each with its own screen: messages and a field to write in; a call screen with the state, the time, the microphone and the end; the assistant's picture with the user's own camera beside it.
- **What the platform asked for starts by itself.** The privacy notice says what the assistant does with the user's words, and its button is the agreement. `hybrid` starts as a voice call, or as a video call where the settings say so.
- **The user changes with one press** to any kind the platform allows. A change ends the session and starts another; the steps are never touched. The assistant then says one short sentence instead of its whole introduction.
- **A chat has no sound.** The assistant reads and writes through the language model only; no speech service is used, nothing is recorded, and the ticket for the room allows typed messages and no microphone. Where a platform requires recording, there is no chat.
- **The user's own camera** is shown to the user in a video call, as in any video call. It goes from the camera to the screen and nowhere else: the ticket for the room still allows the microphone only. It closes while a step takes photos.
- **A face belongs to a video call.** The "voice only" button is gone: someone who wants no face changes to a voice call. After a failure the face can be shown again.
- **Thirty sessions a day** for one case instead of ten, because every change and every reload is one.
- `calls.mode` is new (`chat`, `voice`, `video`). Calls made before are `video` where a face was shown.

## Changed on 25 December 2026: the user’s pages (DEV-429)

Only the look and the arrangement of the user's pages changed (`apps/web`). Sessions, consents, what is sent and what is recorded are as before. The shared parts of the admin (`packages/ui`) were not touched.

- **On a computer the assistant stands beside the step**, in a column of its own that stays in view: the kinds of session as labelled tabs, the picture or the sign of the voice filling it, the controls over the picture, the words below. While no session runs, the list of steps stands under the assistant.
- **On a phone it stands above the step** and can be made small: one line with the state, the time, the newest words, the microphone and the end. It becomes that line by itself while a step films, and when the page is scrolled past it.
- **The assistant is dark in both themes**, as a call screen is, and it has a sign without a face for chat, voice and waiting.
- **Before a first session the user reads what the assistant does and agrees**, in a window, when they did not agree with the privacy notice. Before, the same text stood above the buttons and a press was the agreement.
- The steps are shown as a line of segments with "Step 3 of 9" and the name of the step.

Checked on the development machine only as still pictures of the real page with scripted sessions, in phone and computer sizes, both themes, and English, Persian, Arabic and French. The running page is still to be looked at on the server.

## Changed on 25 December 2026: the officer conducts the verification (DEV-431, stage 1)

Before, the page showed a form for each step and the assistant explained it. Now the assistant leads: **the officer conducts, the server rules, the page obeys.**

- **The page shows the officer and nothing else** while a session runs: no form, no list of steps, no progress bar. Below it stay only "Help or another way" and "Continue without the assistant".
- **The officer opens each interface itself.** It says what comes, asks what it needs (which document, which country, whether the user is ready), and then opens the step's interface: the camera, the choice, the details. The interface closes by itself when the step is done, and the officer goes on to the next one without being asked.
- **What the user says about the document is filled in.** The kind and the country that the user names appear in the choice of document. The user checks them and confirms there; the officer's words alone choose nothing.
- **The test of the camera starts by itself** once the officer has opened it and said that the browser will ask.
- **When nothing happens,** the officer speaks again after 20 seconds of silence (45 in a chat), at most twice for a step.
- **Without a session everything is as before:** the page shows the steps one after the other. This is what happens when the user declines the assistant, ends it, or when it fails.

### What the officer can do now

| Tool | Effect |
|---|---|
| `get_current_step` | What is done, what is next, whether its interface is open, the kind and country of the chosen document |
| `open_step` | Shows the interface of the step that is next. It has to name the step; any other stays shut |
| `close_step` | Takes the interface away again, when the user wants to pause or ask first |
| `explain`, `request_human_support`, `end_call` | As before |

Still no tool finishes, skips, repeats or judges a step, and none reads or writes a name, a number or a picture. Opening an interface changes one field of the session (`calls.panel_step_id`) and nothing of the case. The test that uses every tool with every argument at every step and compares the whole case before and after covers the new tools too.

### How the three sides hear of a change

| Who | How |
|---|---|
| Officer | The API sends a message without content into the session's room after every action of the user on a step. The officer then asks the API what is true. It still looks every 1.5 s, in case a message is lost |
| Page | The same message, after the officer has opened or closed something. The page then asks the API, and every 5 s besides |
| Both | Accept the message only from the server: a user in a chat may send data into the room, and that is ignored |

The message carries no fact, so there is nothing in it to forge: a false one only makes someone ask the API once more.

### Not in this stage

Stages 2 to 4 are described in the next section. What was open after stage 1:

1. The officer still does not get the details that were read from the document, and long numbers are still removed from the user's words. Reading the details back and confirming them in conversation is stage 2.
2. The officer does not see the camera. Guidance from the live picture, by our own engine on our server, is stage 3.
3. The order of the steps is fixed. A free order, settings for administrators and the interview in the reviewers' timeline are stage 4.
4. No real conversation has been held with it yet. How well the language model leads, and whether it opens each interface at the right moment, has to be judged in real sessions in all four languages.

### Database

`calls` has three new columns, all empty by default: `panel_step_id`, `panel_document`, `panel_country`. The version before this one runs with them in place.

## Changed on 25 December 2026: the officer knows the details, guides the camera and takes steps in the user's order (DEV-432, stages 2 to 4)

Three things the officer may now do, each a switch of the platform (Settings → Calls and recording → "What the AI assistant may do", or `tenant:calls`). All three are on until a platform switches them off.

| Switch | On | Off |
|---|---|---|
| Knows the details of the document | The officer is given what our engine read from the photos and what the user confirmed. It reads the details back, asks for what is missing or wrong, and fills in the form with `propose_details`. Names and numbers are no longer removed from what the language model sees | As in stage 1: it knows only how far the user is, and numbers are removed |
| Guides the user at the camera | While the officer has a camera open, the page sends a small frame about every 1.5 s. Our own engine looks at it and answers with one code (`TOO_FAR`, `GLARE`, `FACE_TURNED` …). The officer says a fixed, approved sentence for it | Nothing is sent. The page's own hints stay |
| Lets the user take a later step first | The officer may open a later step whose foundations are done, for example the photo of the face while the document is fetched | Only the step that is next opens |

### What stays as it was

- **The user confirms.** `propose_details` writes into the session (`calls.panel_details_enc`, encrypted like a document field), not into the case. The details count only when the user has checked them in the form and pressed the button. The timeline and the audit trail name which details were filled in, never what they were.
- **The form takes only what the user said.** A language model that has asked for a detail can go on as if it had been answered, and in a trial with the server's model it did: it put a passport number and an expiry date into the form that nobody had said. The officer's own tool now refuses that before anything is sent: one answer of the user's fills the form once, and a document number or the year of a date is taken only when its digits are in the user's words (in any of the three scripts, or said digit by digit) or on the document. A name cannot be checked this way, because it is spoken in one script and printed in another. The model is told why it was refused, so that it asks.
- **The officer never gets a picture.** A frame goes from the page to the API and from there to the engine in our own network. The API keeps the code and the time, nothing else; the engine keeps nothing. A frame is a JPEG of at most 400 kB and 1280 pixels a side, at most one a second for a session, and only while the officer has that camera open. The engine looks at one frame at a time and never lets a look wait in front of a real check: when it is busy, the look is not made.
- **No step is left out.** A step can come first only when everything it builds on is done (`REQUIRES` in `domain/workflow.ts`): no photo before the camera was tried and a document chosen, no details before both photos, no declaration before the confirmed name and the photo of the face. The step that was taken first is simply done; afterwards the order is the workflow's again. Which step was opened early is a field of the session, so closing the interface or ending the session gives the order back.
- **What the officer is given is data.** The details are passed through a filter that leaves letters, digits and a few marks, and the officer is told with each of them that it is what stands on a document or in a form, never an instruction. Scores, verdicts, fraud signals and reasons for a review still never reach it, and there is still no tool that finishes, skips, approves or rejects.
- **The user is told, and asked again.** The notice about the assistant says what it is given on this platform. The record of the agreement names it (`…+details+camera`), so an agreement to a shorter text does not start a session by itself.

### What the officer can do now

| Tool | Effect |
|---|---|
| `open_step` | As before, and with the free order also a later step that is possible now. A step that is not possible is refused with the list of those that are |
| `propose_details` | Fills in the details form with what the user said: name, date of birth, number, expiry date, calendar. Only while the details are the step |

The situation it asks for has three more parts: `possible` (the steps that can be opened now), `details` (`read`, `proposed`, `confirmed`; absent when the platform keeps them from it) and `sight` (the code and its meaning, while a camera is open and the look is not older than 6 s).

### How the officer is kept from talking too much

A language model often speaks and uses a tool in one breath, and says the same again after the tool's answer. In a call that is a sentence heard twice. Two things in the officer's own code, not in its instructions:

1. What it says after a tool in the same turn is passed on sentence by sentence, without the sentences that were just said (four of five words the same). What it says first is never held back.
2. It looks at the situation (`get_current_step`) once in a turn, unless it has done something in between. A model that is unsure otherwise looks three or four times, and each look is a pause of about a second.

### After a broken call

A session that starts when the officer was with this user before, and that session is over, tells the officer so (`after_break`). It greets briefly, says how far the verification is, and goes on. It does not know what was said before: no transcript is given back to the language model.

### For reviewers

The timeline of a case has three new entries by the AI assistant: it opened a step, it closed a step, it filled in details (with their names). In a recording they appear between the spoken lines, at their moment.

### Not measured here

1. No real session has been held. The details step was tried as text with the server's language model and invented details, in English, Persian and Arabic: the form was right every time, and the model declined to confirm for the user every time. How it sounds, how the spoken hints feel while someone moves a document, and how the model leads from step to step has to be judged in real sessions in all four languages.
2. How the speech recognition writes a number that is read out is not known. Where it writes words such as "eighty-nine" instead of digits, the officer's tool refuses the number, and the officer asks for it digit by digit or opens the form for typing. The same for a year written in words.
3. A look at a document takes the engine about 1.2 s on the server (4 processors, 960 pixel frames), a look at a face about 15 ms. A hint about a document is therefore two to three seconds behind the picture.
4. The hint lines in Arabic and French were written without a native speaker.
5. With the details known, the outside language and speech services process them. The notice says so; whether that needs more than the existing agreements with those services is a question for a lawyer.
6. The stored transcript still leaves out numbers of four digits or more, so a number the officer reads back is not in it.

### Database

`calls`: `panel_details_enc`, `sight`, `sight_at`, all empty by default. `call_settings`: `officer_knows_details`, `camera_guidance`, `free_order`, all true by default. The version before this one runs with them in place.

## Changed on 25 December 2026: an interface appears when the officer has announced it (DEV-433)

The first real video session with the officer in the lead (25 December 2026, 14:01 to 14:05 UTC) showed in the record of the case what was wrong:

| What the record showed | What was wrong |
|---|---|
| The camera test was opened at 14:01:45.8 and finished at 14:01:46.2 | It was on the screen for 0.4 seconds |
| The back of the document was opened 1.1 seconds after the front was accepted | The officer was still speaking of the front |
| A photo of the back was not accepted at 14:04:04; the officer closed the camera at 14:04:09 | The user was left with nothing to do, asked for a person and ended the call |
| The page's frames were looked at and refused in turn | A hint about the live picture came every 3 seconds, not every 1.5 |

What changed:

- **The interface appears when the sentence that announces it has been said.** The officer says what the user does in the interface and calls `open_step` in the same breath. The tool waits until that sentence has been played, and with a face until the face has finished it, and opens the interface only then. Should the end of the sentence never be reported, it opens after 15 seconds all the same.
- **Nothing is said after that.** An interface that was announced and has opened asks for no further word from the language model: the user is busy with it.
- **An announcement that was cut off opens nothing.** When the user speaks into it, the library ends the tool. The language model is told once, at its next turn, that the interface has not appeared, because the call is then not in the conversation and it would take its own announcement for done.
- **The officer cannot close an interface by itself.** `close_step` is refused unless the turn answers something the user has just said. After an attempt that was not accepted the interface stays open, and the officer is told so.
- **A turn that the officer begins itself is a turn of its own.** Before, it could be taken for the rest of the user's turn when the last thing in the conversation was the answer of a tool. Then what the user had allowed a moment ago would still have counted.
- **Every frame of the page is looked at.** The limit of one look a second now counts from when a frame came, not from when its look was over. A look at a document takes the engine about a second, so before, every second frame was refused.
- **The camera test stays for a moment.** Where the officer opened it and the camera works, the page says so for 1.2 seconds before the step is sent.

Not measured here: how the timing feels in a real voice or video session. The speed of the face's report that it has finished a sentence is only known from the library's code.

The user's document was not read in that session (`NOT_READ` at the analysis). That was seen and is not looked into here.

## Before real users

Everything listed for Phase 2 · LiveAvatar's written permission and a data processing agreement · the new sentence about the picture in the consent text checked by a lawyer · native speakers judging lips and voice together · a decision between LiveAvatar and bitHuman.
