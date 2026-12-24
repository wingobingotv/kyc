import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { TokenVerifier } from "livekit-server-sdk";
import { afterAll, beforeAll, expect, it } from "vitest";
import { liveKitRooms, type CallRooms } from "../src/adapters/rooms.js";

const SECRET = "s".repeat(48);
const asked: string[] = [];
let server: Server;
let rooms: CallRooms;
beforeAll(async () => {
  server = createServer((request, response) => {
    asked.push(request.url!.split("/").at(-1)!);
    response.writeHead(200, { "content-type": "application/json" }).end("{}");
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
it("gives the user a short ticket for one room, for the microphone and nothing else", async () => {
  const claims = await new TokenVerifier("kyc", SECRET).verify(await rooms.userToken("call_1"));
  expect(claims.video).toEqual({ roomJoin: true, room: "call_1", canSubscribe: true, canPublish: true, canPublishSources: ["microphone"], canPublishData: false, canUpdateOwnMetadata: false });
  expect(claims.exp! - Math.floor(Date.now() / 1000)).toBeLessThanOrEqual(600);
});
