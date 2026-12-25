import { AccessToken, AgentDispatchClient, DataPacket_Kind, EgressClient, EgressStatus, EncodedFileType, RoomServiceClient, StartEgressRequest, TrackSource } from "livekit-server-sdk";

/** Must match agent_name in apps/agent/kyc_officer/call.py. */
const OFFICER = "kyc-officer";
/** Must match CHANGED in apps/agent/kyc_officer/call.py and in the web app's useCall.ts. */
export const CHANGED = "kyc.changed";
const JOIN_SECONDS = 600;
/** Seconds. How long an empty room waits for someone, and for someone who lost the connection. */
const EMPTY = { emptyTimeout: 60, departureTimeout: 20 };

/** The media server, as far as the service needs it. */
export interface CallRooms {
  /** Where the browser connects. */
  readonly publicUrl: string;
  /** Opens the room and asks an officer to join. `brief` reaches only the officer. */
  open(room: string, brief: string): Promise<void>;
  /** `typed`: a chat. The user may write into the room and send no sound. In a call it is the other way round. */
  userToken(room: string, typed: boolean): Promise<string>;
  close(room: string): Promise<void>;
  /** Tells everyone in the room that something has changed. It says nothing else: each one asks the API what. */
  tell(room: string): Promise<void>;
  /**
   * The officer's face has a room of its own. The media server passes captions and other messages to everyone
   * in a room, also to someone who may not subscribe. So the provider of the face never enters the call itself.
   */
  openFace(room: string): Promise<void>;
  faceToken(room: string, who: FaceGuest): Promise<string>;
  /** Starts the recorder, which works on the server: what happens to the user's browser makes no difference to it. Returns the recorder's id. */
  record(room: string, what: RecordingOrder): Promise<string>;
  /** Null when the media server no longer knows this recorder. */
  recorder(id: string): Promise<RecorderState | null>;
  stopRecorder(id: string): Promise<void>;
  /** Whether a recorder is really in the room. Null when there is no such room. */
  isRecorded(room: string): Promise<boolean | null>;
}
export interface RecordingOrder {
  /** The call: the user on the left channel, the officer on the right. The face: its sound, with or without its picture. */
  source: "call" | "face" | "face-sound";
  file: string;
  quality: string;
}
export interface RecorderState {
  state: "starting" | "running" | "ending" | "done" | "failed";
  startedAt: Date | null;
  durationMs: number;
  sizeBytes: number;
}
/**
 * `face` is the outside provider: only it sends sound and a picture. The other two only watch.
 * LiveAvatar refuses a ticket that may not also subscribe and send messages. There is nothing for it to receive, because
 * nobody else can send into this room, and nobody reads messages here.
 */
export type FaceGuest = "user" | "officer" | "face";

export interface LiveKitSettings {
  url: string;
  publicUrl: string;
  apiKey: string;
  apiSecret: string;
}

const STATES: Record<EgressStatus, RecorderState["state"]> = {
  [EgressStatus.EGRESS_STARTING]: "starting", [EgressStatus.EGRESS_ACTIVE]: "running", [EgressStatus.EGRESS_ENDING]: "ending", [EgressStatus.EGRESS_COMPLETE]: "done",
  // The longest time was reached. The file is good up to there.
  [EgressStatus.EGRESS_LIMIT_REACHED]: "done", [EgressStatus.EGRESS_FAILED]: "failed", [EgressStatus.EGRESS_ABORTED]: "failed",
};
/** Enum values of LiveKit's protocol that the SDK does not export: AudioChannel and ParticipantInfo.Kind. */
const LEFT = 1;
const RIGHT = 2;
const AGENT = 4;
const SOUND = { audioBitrate: 96, audioFrequency: 48_000 };
const QUALITY: Record<string, object> = {
  standard: { width: 1280, height: 720, framerate: 30, videoBitrate: 1500, ...SOUND },
  low: { width: 640, height: 360, framerate: 24, videoBitrate: 500, ...SOUND },
};

export function recordingRequest(room: string, { source, file, quality }: RecordingOrder): StartEgressRequest {
  return new StartEgressRequest({
    roomName: room,
    source: {
      case: "media",
      value: source === "call"
        ? { audio: { routes: [{ match: { case: "participantIdentity", value: "user" }, channel: LEFT }, { match: { case: "participantKind", value: AGENT }, channel: RIGHT }] } }
        : { audio: { routes: [{ match: { case: "participantIdentity", value: "face" } }] }, ...(source === "face" ? { video: { case: "participantVideo", value: { identity: "face" } } } : {}) },
    },
    encoding: { case: "advanced", value: QUALITY[quality] ?? QUALITY.standard! },
    // Without the manifest: it would be a second file, with the names of the room and its guests.
    outputs: [{ config: { case: "file", value: { fileType: EncodedFileType.MP4, filepath: file, disableManifest: true } } }],
  });
}

export function liveKitRooms(settings: LiveKitSettings): CallRooms {
  const options = { requestTimeout: 5 };
  const dispatch = new AgentDispatchClient(settings.url, settings.apiKey, settings.apiSecret, options);
  const rooms = new RoomServiceClient(settings.url, settings.apiKey, settings.apiSecret, options);
  const recorders = new EgressClient(settings.url, settings.apiKey, settings.apiSecret, options);
  return {
    publicUrl: settings.publicUrl,
    // The server is told not to make rooms by itself (`auto_create: false`), so an old ticket cannot reopen a closed one.
    open: async (room, brief) => {
      await rooms.createRoom({ name: room, maxParticipants: 2, ...EMPTY });
      await dispatch.createDispatch(room, OFFICER, { metadata: brief });
    },
    userToken: (room, typed) => {
      const token = new AccessToken(settings.apiKey, settings.apiSecret, { identity: "user", ttl: JOIN_SECONDS });
      // Microphone only: the camera picture never enters the room, whatever the page does. In a chat not even that, only what is typed.
      token.addGrant({ roomJoin: true, room, canSubscribe: true, canPublish: !typed, canPublishSources: typed ? [] : [TrackSource.MICROPHONE], canPublishData: typed, canUpdateOwnMetadata: false });
      return token.toJwt();
    },
    close: (room) => rooms.deleteRoom(room),
    tell: (room) => rooms.sendData(room, new Uint8Array([1]), DataPacket_Kind.RELIABLE, { topic: CHANGED }),
    // `syncStreams`: only then does the browser know that the sound and the picture belong together. Otherwise it plays each
    // as soon as it arrives, and the lips come after the words. Firefox does not support it.
    openFace: async (room) => void (await rooms.createRoom({ name: room, maxParticipants: 3, syncStreams: true, ...EMPTY })),
    faceToken: (room, who) => {
      const token = new AccessToken(settings.apiKey, settings.apiSecret, { identity: who, ttl: JOIN_SECONDS });
      token.addGrant({ roomJoin: true, room, canSubscribe: true, canPublish: who === "face", canPublishData: who === "face", canUpdateOwnMetadata: false });
      return token.toJwt();
    },
    record: async (room, what) => (await recorders.startEgress(recordingRequest(room, what))).egressId,
    recorder: async (id) => {
      const info = (await recorders.listEgress({ egressId: id })).find((e) => e.egressId === id);
      if (!info) return null;
      const file = info.fileResults[0];
      return { state: STATES[info.status], startedAt: file?.startedAt ? new Date(Number(file.startedAt / 1_000_000n)) : null, durationMs: Number((file?.duration ?? 0n) / 1_000_000n), sizeBytes: Number(file?.size ?? 0n) };
    },
    stopRecorder: async (id) => void (await recorders.stopEgress(id)),
    isRecorded: async (room) => (await rooms.listRooms([room]))[0]?.activeRecording ?? null,
  };
}
