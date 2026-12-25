import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import type { RouteSpec } from "../src/http/route.js";
import { routes } from "../src/http/routes.js";
import { World } from "./harness.js";

interface Schema { $ref?: string; type?: string; required?: string[]; properties?: Record<string, Schema>; items?: Schema; enum?: string[] }
interface Operation { security: Record<string, never[]>[]; parameters?: { name: string; required?: boolean }[]; requestBody?: { $ref?: string; content?: Record<string, { schema: Schema }> }; responses: Record<string, { $ref?: string; content?: Record<string, { schema: Schema }> }> }
const doc = parse(readFileSync(new URL("../../../docs/openapi.yaml", import.meta.url), "utf8")) as { paths: Record<string, Record<string, Operation>>; components: unknown };
const SCHEME: Record<string, string> = { platform: "signedRequest", admin: "adminSession", panel: "panelAdministrator", user: "userSession", officer: "officerCall" };

/** Follows a reference inside the document. A broken one throws. */
function resolve<T extends { $ref?: string }>(node: T): T {
  if (!node.$ref) return node;
  const found = node.$ref.replace("#/", "").split("/").reduce<unknown>((at, key) => (at as Record<string, unknown>)?.[key], doc);
  if (!found) throw new Error(`${node.$ref} does not exist`);
  return resolve(found as T);
}
/** Field names, with "!" for required ones, all the way down. */
function fields(schema: Schema, at = ""): string[] {
  const s = resolve(schema);
  if (s.items) return fields(s.items, `${at}[]`);
  return Object.entries(s.properties ?? {}).flatMap(([name, child]) => [`${at}.${name}${s.required?.includes(name) ? "!" : ""}`, ...fields(child, `${at}.${name}`)]);
}
interface Described { flags?: { presence?: string }; keys?: Record<string, Described>; items?: Described[] }
function joiFields(d: Described, at = ""): string[] {
  if (d.items?.[0]) return joiFields(d.items[0], `${at}[]`);
  return Object.entries(d.keys ?? {}).filter(([, child]) => child.flags?.presence !== "forbidden").flatMap(([name, child]) => [`${at}.${name}${child.flags?.presence === "required" ? "!" : ""}`, ...joiFields(child, `${at}.${name}`)]);
}

let w: World;
let specs: RouteSpec[];
beforeAll(async () => {
  w = await World.start();
  specs = routes(w.app);
});
afterAll(() => w.stop());

describe("docs/openapi.yaml", () => {
  const operation = (r: RouteSpec): Operation => doc.paths[r.path]![r.method.toLowerCase()]!;

  it("describes exactly the routes that exist", () => {
    const written = Object.entries(doc.paths).flatMap(([path, methods]) => Object.keys(methods).map((m) => `${m.toUpperCase()} ${path}`));
    expect(written.sort()).toEqual(specs.map((r) => `${r.method} ${r.path}`).sort());
  });
  it("names the credentials that are really accepted", () => {
    for (const r of specs) expect([r.path, operation(r).security.map((s) => Object.keys(s)[0]).sort()]).toEqual([r.path, r.access.filter((a) => a !== "public").map((a) => SCHEME[a]).sort()]);
  });
  it("lists the same body and query fields, required or not", () => {
    for (const r of specs) {
      const body = operation(r).requestBody;
      const json = body && resolve(body).content?.["application/json"];
      expect([r.path, json ? fields(json.schema).sort() : []]).toEqual([r.path, r.body ? joiFields(r.body.describe() as Described).sort() : []]);
      expect([r.path, (operation(r).parameters ?? []).map((p) => `.${p.name}${p.required ? "!" : ""}`).sort()]).toEqual([r.path, r.query ? joiFields(r.query.describe() as Described).sort() : []]);
      expect([r.path, Boolean(body && resolve(body).content?.["application/octet-stream"])]).toEqual([r.path, Boolean(r.binary)]);
    }
  });
  it("answers with the fields it promises", async () => {
    const { platform } = await w.tenant("contract");
    const { caseId } = await platform.requireVerification("c-1");
    const promised = (path: string): string[] => {
      const s = resolve(resolve(doc.paths[path]!.get!.responses["200"]!).content!["application/json"]!.schema);
      return Object.keys(s.properties!).sort();
    };
    for (const [path, url] of [
      ["/verification-cases", "/v1/verification-cases"], ["/verification-cases/{caseId}", `/v1/verification-cases/${caseId}`], ["/verification-cases/{caseId}/status", `/v1/verification-cases/${caseId}/status`],
      ["/external-users/{externalUserId}/verification-status", "/v1/external-users/c-1/verification-status"], ["/external-users/{externalUserId}/active-verification-case", "/v1/external-users/c-1/active-verification-case"],
    ] as const) expect([path, Object.keys((await platform.call<object>("GET", url)).body).sort()]).toEqual([path, promised(path)]);
  });
  it("lists every error code in the source", () => {
    const src = new URL("../src/", import.meta.url);
    const text = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && !f.startsWith("gen")).map((f) => readFileSync(new URL(f, src), "utf8")).join("\n");
    const used = new Set([...text.matchAll(/ApiError\(\w+, "([A-Z_]+)"/g)].map((m) => m[1]!).concat("FILE_TOO_LARGE", "INTERNAL_ERROR"));
    const error = resolve(doc.paths["/keys"]!.get!.responses.default!).content!["application/json"]!.schema;
    expect([...error.properties!.error!.properties!.code!.enum!].sort()).toEqual([...used].sort());
  });
});
