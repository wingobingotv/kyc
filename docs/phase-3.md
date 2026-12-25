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

## Before real users

Everything listed for Phase 2 · LiveAvatar's written permission and a data processing agreement · the new sentence about the picture in the consent text checked by a lawyer · native speakers judging lips and voice together · a decision between LiveAvatar and bitHuman.
