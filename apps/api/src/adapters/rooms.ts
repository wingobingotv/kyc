import { AccessToken, AgentDispatchClient, RoomServiceClient, TrackSource } from "livekit-server-sdk";

/** Must match agent_name in apps/agent/kyc_officer/__main__.py. */
const OFFICER = "kyc-officer";
const JOIN_SECONDS = 600;
/** Seconds. How long an empty room waits for someone, and for someone who lost the connection. */
const EMPTY = { emptyTimeout: 60, departureTimeout: 20 };

/** The media server, as far as the service needs it. */
export interface CallRooms {
  /** Where the browser connects. */
  readonly publicUrl: string;
  /** Opens the room and asks an officer to join. `brief` reaches only the officer. */
  open(room: string, brief: string): Promise<void>;
  userToken(room: string): Promise<string>;
  close(room: string): Promise<void>;
  /**
   * The officer's face has a room of its own. The media server passes captions and other messages to everyone
   * in a room, also to someone who may not subscribe. So the provider of the face never enters the call itself.
   */
  openFace(room: string): Promise<void>;
  faceToken(room: string, who: FaceGuest): Promise<string>;
}
/** `face` is the outside provider: it sends, and receives nothing. The other two only watch. */
export type FaceGuest = "user" | "officer" | "face";

export interface LiveKitSettings {
  url: string;
  publicUrl: string;
  apiKey: string;
  apiSecret: string;
}

export function liveKitRooms(settings: LiveKitSettings): CallRooms {
  const options = { requestTimeout: 5 };
  const dispatch = new AgentDispatchClient(settings.url, settings.apiKey, settings.apiSecret, options);
  const rooms = new RoomServiceClient(settings.url, settings.apiKey, settings.apiSecret, options);
  return {
    publicUrl: settings.publicUrl,
    // The server is told not to make rooms by itself (`auto_create: false`), so an old ticket cannot reopen a closed one.
    open: async (room, brief) => {
      await rooms.createRoom({ name: room, maxParticipants: 2, ...EMPTY });
      await dispatch.createDispatch(room, OFFICER, { metadata: brief });
    },
    userToken: (room) => {
      const token = new AccessToken(settings.apiKey, settings.apiSecret, { identity: "user", ttl: JOIN_SECONDS });
      // Microphone only: the camera picture never enters the room, whatever the page does.
      token.addGrant({ roomJoin: true, room, canSubscribe: true, canPublish: true, canPublishSources: [TrackSource.MICROPHONE], canPublishData: false, canUpdateOwnMetadata: false });
      return token.toJwt();
    },
    close: (room) => rooms.deleteRoom(room),
    openFace: async (room) => void (await rooms.createRoom({ name: room, maxParticipants: 3, ...EMPTY })),
    faceToken: (room, who) => {
      const token = new AccessToken(settings.apiKey, settings.apiSecret, { identity: who, ttl: JOIN_SECONDS });
      token.addGrant({ roomJoin: true, room, canSubscribe: who !== "face", canPublish: who === "face", canPublishData: false, canUpdateOwnMetadata: false });
      return token.toJwt();
    },
  };
}
