import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { TokenVerifier } from "livekit-server-sdk";
import { afterAll, beforeAll, expect, it } from "vitest";
import { liveKitRooms, type CallRooms, type FaceGuest } from "../src/adapters/rooms.js";

/** What Egress 1.16 answers, in the JSON form of LiveKit's protocol. */
const answers: Record<string, object> = {
  StartEgress: { egressId: "EG_1", status: "EGRESS_STARTING" },
  ListEgress: { items: [{ egressId: "EG_1", status: "EGRESS_COMPLETE", fileResults: [{ startedAt: "1798189200500000000", endedAt: "1798189260750000000", duration: "60250000000", size: "1234567" }] }] },
};
const SECRET = "s".repeat(48);
const asked: string[] = [];
const sent: unknown[] = [];
let server: Server;
let rooms: CallRooms;
beforeAll(async () => {
  server = createServer(async (request, response) => {
    const method = request.url!.split("/").at(-1)!;
    asked.push(method);
    const body: Buffer[] = [];
    for await (const chunk of request) body.push(chunk as Buffer);
    sent.push(JSON.parse(Buffer.concat(body).toString()));
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answers[method] ?? {}));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  rooms = liveKitRooms({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, publicUrl: "wss://rtc.test", apiKey: "kyc", apiSecret: SECRET });
});
afterAll(() => server.close());

it("makes the room before it asks for an officer", async () => {
  await rooms.open("call_1", "{}");
  await rooms.close("call_1");
  expect(asked).toEqual(["CreateRoom", "CreateDispatch", "DeleteRoom"]);
});
it("records the two voices apart, by who they belong to, and nothing else of the user", async () => {
  expect(await rooms.record("call_1", { source: "call", file: "/recordings/a.mp4", quality: "standard" })).toBe("EG_1");
  expect(sent.at(-1)).toMatchObject({
    roomName: "call_1",
    media: { audio: { routes: [{ participantIdentity: "user", channel: "AUDIO_CHANNEL_LEFT" }, { participantKind: "AGENT", channel: "AUDIO_CHANNEL_RIGHT" }] } },
    outputs: [{ file: { fileType: "MP4", filepath: "/recordings/a.mp4", disableManifest: true } }],
  });
  expect(JSON.stringify(sent.at(-1))).not.toMatch(/participantVideo|captureAll/);
});
it("records the officer's face with or without its picture", async () => {
  await rooms.record("call_1_face_1", { source: "face", file: "/recordings/b.mp4", quality: "low" });
  expect(sent.at(-1)).toMatchObject({ media: { participantVideo: { identity: "face" }, audio: { routes: [{ participantIdentity: "face" }] } }, advanced: { width: 640, height: 360 } });
  await rooms.record("call_1_face_1", { source: "face-sound", file: "/recordings/c.mp4", quality: "low" });
  expect(JSON.stringify(sent.at(-1))).not.toContain("participantVideo");
});
it("reads what the recorder says about its file", async () => {
  expect(await rooms.recorder("EG_1")).toEqual({ state: "done", startedAt: new Date(1_798_189_200_500), durationMs: 60_250, sizeBytes: 1_234_567 });
  expect(await rooms.recorder("EG_2")).toBeNull();
  expect(await rooms.isRecorded("call_1")).toBeNull();
});
it("keeps the lips of the face together with its voice", async () => {
  await rooms.openFace("call_1_face_1");
  expect(asked.at(-1)).toBe("CreateRoom");
  expect(sent.at(-1)).toMatchObject({ name: "call_1_face_1", maxParticipants: 3, syncStreams: true });
});
it("lets only the provider of the face send into its own room, with the rights that LiveAvatar insists on", async () => {
  const video = async (who: FaceGuest): Promise<unknown> => (await new TokenVerifier("kyc", SECRET).verify(await rooms.faceToken("call_1_face_1", who))).video;
  const base = { roomJoin: true, room: "call_1_face_1", canSubscribe: true, canUpdateOwnMetadata: false };
  expect(await video("face")).toEqual({ ...base, canPublish: true, canPublishData: true });
  for (const who of ["user", "officer"] as const) expect(await video(who)).toEqual({ ...base, canPublish: false, canPublishData: false });
});
it("gives the user a short ticket for one room, for the microphone and nothing else", async () => {
  const claims = await new TokenVerifier("kyc", SECRET).verify(await rooms.userToken("call_1", false));
  expect(claims.video).toEqual({ roomJoin: true, room: "call_1", canSubscribe: true, canPublish: true, canPublishSources: ["microphone"], canPublishData: false, canUpdateOwnMetadata: false });
  expect(claims.exp! - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(600);
});
it("lets the user of a chat write, and send no sound or picture", async () => {
  const claims = await new TokenVerifier("kyc", SECRET).verify(await rooms.userToken("call_1", true));
  expect(claims.video).toEqual({ roomJoin: true, room: "call_1", canSubscribe: true, canPublish: false, canPublishSources: [], canPublishData: true, canUpdateOwnMetadata: false });
});
