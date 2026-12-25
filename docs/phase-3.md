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

1. The officer still does not get the details that were read from the document, and long numbers are still removed from the user's words. Reading the details back and confirming them in conversation is stage 2.
2. The officer does not see the camera. Guidance from the live picture, by our own engine on our server, is stage 3.
3. The order of the steps is fixed. A free order, settings for administrators and the interview in the reviewers' timeline are stage 4.
4. No real conversation has been held with it yet. How well the language model leads, and whether it opens each interface at the right moment, has to be judged in real sessions in all four languages.

### Database

`calls` has three new columns, all empty by default: `panel_step_id`, `panel_document`, `panel_country`. The version before this one runs with them in place.

## Before real users

Everything listed for Phase 2 · LiveAvatar's written permission and a data processing agreement · the new sentence about the picture in the consent text checked by a lawyer · native speakers judging lips and voice together · a decision between LiveAvatar and bitHuman.
