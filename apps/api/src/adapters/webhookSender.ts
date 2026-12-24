import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

export interface WebhookSender {
  /** Resolves with the HTTP status. Rejects when no answer was received. */
  send(url: string, headers: Record<string, string>, body: Buffer): Promise<number>;
}

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");

/** Only public addresses. For IPv6 that is 2000::/3, minus the ranges that embed an IPv4 address. */
export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !blocked.check(address, "ipv4");
  if (isIP(address) !== 6) return false;
  const first = parseInt(address.split(":")[0] || "0", 16);
  const second = parseInt(address.split(":")[1] || "0", 16);
  if (first < 0x2000 || first > 0x3fff) return false;
  return first !== 0x2002 && !(first === 0x2001 && (second === 0 || second === 0xdb8));
}

/** Checks the address that is actually connected to, so a name cannot change between the check and the call. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, found) => {
    const addresses = found as LookupAddress[];
    if (err) return callback(err, "", 0);
    if (addresses.length === 0 || !addresses.every((a) => isPublicAddress(a.address))) {
      return callback(Object.assign(new Error("Address is not public"), { code: "EBLOCKED" }), "", 0);
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

/** HTTPS only, public addresses only, and redirects are never followed. */
export const httpsSender: WebhookSender = {
  send: (url, headers, body) =>
    new Promise((resolve, reject) => {
      const target = new URL(url);
      const host = target.hostname.replace(/^\[|\]$/g, "");
      if (target.protocol !== "https:" || (isIP(host) && !isPublicAddress(host))) return reject(new Error("URL is not allowed"));
      const req = request(target, { method: "POST", headers: { ...headers, "content-length": body.length }, lookup: publicLookup, timeout: 10_000 }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("timeout", () => req.destroy(new Error("Timed out")));
      req.on("error", reject);
      req.end(body);
    }),
};
