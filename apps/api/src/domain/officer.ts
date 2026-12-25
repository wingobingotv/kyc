/**
 * What the AI officer may know and do. It leads the conversation, it opens and closes the interface of a step that the
 * workflow allows now, and it can fill in the details form with what the user said, for the user to confirm there. There
 * is no tool that finishes, skips or judges a step, so nothing said in a call can: the user does each step in its
 * interface, and the checks are the server's.
 */
export const OFFICER_TOOLS = ["get_current_step", "open_step", "close_step", "propose_details", "explain", "request_human_support", "end_call"] as const;
export type OfficerTool = (typeof OFFICER_TOOLS)[number];

export const TOPICS = ["why", "documents", "privacy", "face_check", "duration", "result", "decline", "safety"] as const;
export type Topic = (typeof TOPICS)[number];

export const SUPPORT_KINDS = ["HELP", "HUMAN_ALTERNATIVE", "PRIVATE_CONCERN"] as const;

/**
 * Each step as the officer conducts it: what to settle in conversation before its interface is opened, and what the
 * user sees and does in it. The officer says it in the user's language and in its own words.
 */
const STEP_GUIDE: Record<string, [before: string, inside: string]> = {
  DEVICE_CHECK: [
    "Say that you first make sure that the camera works, and that the browser will ask for permission to use it.",
    "The interface tests the camera by itself as soon as it is open. The user only allows the camera when the browser asks; nothing is photographed. If the user says that the camera is refused, they allow it in the browser's address bar and press the button to try again. If it says that the camera is not sharp enough, a phone or a better camera is needed.",
  ],
  DOCUMENT_SELECTION: [
    "Ask which identity document the user has at hand and which country issued it. Open the interface with what they said.",
    "The interface shows the kind of document and the country, filled in with what you passed. The user checks both, changes them if they are wrong, and confirms with the button.",
  ],
  DOCUMENT_FRONT: [
    "Ask the user to have the document ready: on a dark, plain surface, in good light and without reflections.",
    "The interface is the camera. The user photographs the front of the document (for a passport, the page with the photo): all four corners in the frame, hold still, press the button, then look whether the text is readable and confirm, or take it again.",
  ],
  DOCUMENT_BACK: [
    "Ask the user to turn the document over.",
    "The interface is the camera. The user photographs the back in the same way as the front.",
  ],
  DOCUMENT_ANALYSIS: [
    "Say that the user now checks what was read from the photo.",
    "The interface shows the details that were read from the photo, or empty fields. The user compares every detail with the document, corrects or types it exactly as printed, and confirms. You are not shown these details.",
  ],
  ACTIVE_LIVENESS: [
    "Say that a short check of the face follows: three small movements of the head or face, each filmed for three seconds. Ask whether the user is ready and has light on the face.",
    "The interface asks for three movements, one after the other. Keep the face in the oval, make the movement slowly when the screen says so, and come back to the middle. Nobody can know the movements beforehand. Someone who cannot make them presses the button for another way, and a person helps.",
  ],
  PASSIVE_LIVENESS: [
    "Say that a photo of the user's face follows: even light from the front, no hat or sunglasses, nobody else in the picture.",
    "The interface is the camera with an oval. The user looks straight at the camera, takes the photo and confirms it.",
  ],
  VIDEO_DECLARATION: [
    "Say that the user will be filmed with sound while saying one sentence, that the sentence is read to them first, and that you are silent while it is filmed.",
    "The user agrees and presses start. The sentence is then read out to them. They start the recording, read the whole sentence from the screen in a normal voice, say every digit of the code, and press done. Someone who cannot do this presses the button for another way, and a person helps.",
  ],
};

/** The same codes as `problem.*` in the web app. Some come from our checks and some from a reviewer. */
export const PROBLEM_GUIDE: Record<string, string> = {
  TOO_SMALL: "The photo was too small to read. A phone or a better camera is needed.",
  TOO_DARK: "The photo was too dark. Turn on a light or move to a window.",
  TOO_BRIGHT: "The photo was too bright. Move away from direct light or a lamp.",
  BLURRED: "The photo was blurred. Hold still for a moment before pressing the button.",
  CHECK_DIGIT_INVALID: "The national number does not look right. Compare it with the document digit by digit and correct it on the screen.",
  UNREADABLE: "The reviewer could not read this. Please send it once more.",
  GLARE: "Light was reflected on the document. Tilt it a little or move away from the lamp.",
  CROPPED: "Part of the document was cut off. All four corners must be in the frame.",
  WRONG_DOCUMENT: "This was not the document that was chosen. Please send the right one.",
  DETAILS_MISMATCH: "The typed details do not match the document. Please type them again.",
  NO_DOCUMENT: "No document could be seen in the photo. Put it in the middle of the frame.",
  TILTED: "The document was photographed from the side. Hold the phone straight above it.",
  NO_PORTRAIT: "The photo on the document could not be seen. Use the side with the photo and avoid reflections.",
  FACE_NOT_VISIBLE: "No face could be seen. Hold the phone at eye level and take off a hat or sunglasses.",
  MORE_THAN_ONE_FACE: "More than one face was in the picture. Only the user may be in it.",
  FACE_TOO_FAR: "The face was too far away. Come closer until it fills the oval.",
  FACE_TURNED: "The face was turned away. Look straight at the camera.",
  MOVEMENT_NOT_SEEN: "The movement could not be seen. Do it a little more clearly, and only when the screen says so.",
  TOO_SLOW: "The time for this movement was over. The screen shows a new one.",
  NO_PICTURE: "The video could not be used. Record it once more.",
  NO_SOUND: "Nothing could be heard. Allow the microphone and speak a little louder.",
  CODE_NOT_HEARD: "The code could not be understood. The screen shows a new one; say every digit slowly.",
  ADDITIONAL_CHECK: "The platform needs this one more step from the user.",
  FACE_NOT_CLEAR: "The face could not be seen clearly. Please take a new photo in even light.",
};

/** The same step where the officer is given the details: it reads them back and takes corrections, and the user still confirms on the screen. */
const DETAILS_GUIDE: [before: string, inside: string] = [
  "Go through the details with the user: read back what was read from the photo, one detail at a time, and ask whether each is right. What was read is in the form already. Where nothing was read, ask for it exactly as printed on the document. Pass on every detail the user gives or corrects with propose_details at once; when they correct one part, put the whole detail together yourself. Then open the interface, so that the user can confirm.",
  "The interface shows the details, filled in with what was read and with what you passed on. The user compares every detail with the document, corrects it there if needed, and confirms with the button. Only that confirmation counts: nothing you say or pass on does.",
];

/** The steps whose interface is a camera that our own engine can look through, and what it is held up for. */
export const WATCHED: Record<string, "front" | "back" | "face"> = { DOCUMENT_FRONT: "front", DOCUMENT_BACK: "back", PASSIVE_LIVENESS: "face" };

/**
 * What the engine can say about a live camera picture, for the officer to pass on. A hint and nothing more: whether a
 * photo is good enough is decided when it is taken. An answer that is not in this list is dropped.
 */
export const SIGHT_GUIDE: Record<string, string> = {
  GOOD: "The picture looks right: the user can hold still and take the photo.",
  TOO_DARK: "The picture is too dark: more light is needed.",
  TOO_BRIGHT: "The picture is too bright: away from direct light.",
  NO_DOCUMENT: "No document can be seen: it belongs in the middle of the frame.",
  TOO_FAR: "The document is too far away: closer, until it fills the frame.",
  CROPPED: "Part of the document is outside the picture: all four corners must be in it.",
  TILTED: "The document is at an angle: hold the phone straight above it.",
  GLARE: "Light is reflected on the document: tilt it a little or move away from the lamp.",
  NO_PORTRAIT: "The photo on the document cannot be seen: the side with the photo, without reflections.",
  FACE_NOT_VISIBLE: "No face can be seen: hold the phone at eye level, without a hat or sunglasses.",
  MORE_THAN_ONE_FACE: "More than one face is in the picture: only the user may be in it.",
  FACE_TOO_FAR: "The face is too far away: closer, until it fills the oval.",
  FACE_TURNED: "The face is turned away: look straight at the camera.",
  FACE_OFF_CENTRE: "The face is not in the middle: move it into the oval.",
};

export function guide(step: string, problem: string | null, knows = false): { before: string; instruction: string; problem: string | null } {
  const [before, inside] = (knows && step === "DOCUMENT_ANALYSIS" ? DETAILS_GUIDE : STEP_GUIDE[step]) ?? ["Say what comes next.", "The user follows the instructions in the interface."];
  return { before, instruction: inside, problem: problem ? (PROBLEM_GUIDE[problem] ?? "This step has to be done again. The interface shows how.") : null };
}

interface Facts {
  platform: string;
  documents: string[];
  documentDays: number;
  faceDays: number;
  /** Null when the user did not agree to a recording of this call. */
  recording: { days: number; transcript: boolean } | null;
  /** What the officer of this platform is given in a session. */
  knows: boolean;
  watches: boolean;
}

export function explain(topic: Topic, f: Facts): string {
  return {
    why: `${f.platform} has to know who its customers are. That is a legal duty, and it also protects accounts from being used by someone else.`,
    documents: `Accepted documents: ${f.documents.map((d) => d.toLowerCase().replaceAll("_", " ")).join(", ")}. It must be the original, valid and the user's own.`,
    privacy: `Photos and details are stored encrypted. Only authorised reviewers of ${f.platform} open them, and each view is recorded. Documents are kept for ${f.documentDays} days and face photos for ${f.faceDays} days after the decision. ${f.recording ? `The user agreed that this call is recorded${f.recording.transcript ? " and written down" : ""}. That is kept for ${f.recording.days} days after the case ends. The user's own camera is not part of it.` : "This call is not recorded."}${f.knows ? " In this conversation the assistant is given the details read from the document and the ones the user confirmed, so that it can go through them with the user; what is said goes to the services named in the notice." : ""}${f.watches ? ` While a camera is open here, software of ${f.platform} on its own server looks at the live picture to say what to improve; that picture is not stored and goes to no other company.` : ""} The full notice is on the screen of the first step.`,
    face_check: "Software compares the face photo, the movements and the document, and a person looks at the result and decides. It is optional: without it, a person arranges another way.",
    duration: "The verification usually takes a few minutes. How long the review takes depends on the reviewers; no time can be promised.",
    result: `A person at ${f.platform} reviews everything and decides. Neither the officer nor this call can say or influence the result. The user is told by ${f.platform}.`,
    decline: "The user can stop at any time and continue later where they stopped, go on by themselves on the screen without the officer, or ask for a person.",
    safety: "Nobody should be made to do this. Someone who is under pressure can ask for a private contact, and only a reviewer sees that.",
  }[topic];
}
