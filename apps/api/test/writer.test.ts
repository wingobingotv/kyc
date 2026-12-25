import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { checkProvider } from "../src/adapters/providers.js";
import { openAiWriter } from "../src/adapters/writer.js";
import { loadConfig, type Config } from "../src/core/config.js";
import { buildReport, writerPrompt } from "../src/domain/report.js";
import { CASES, FACTS, isIn, judge, TRAP_WORD, type WriterCase } from "../src/domain/writerCases.js";

const file = (path: string): string => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const env = (over: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  DATABASE_URL: "postgresql://x", KYC_MASTER_KEY: randomBytes(32).toString("base64"), KYC_SIGNING_KEY_ID: "kyc-1",
  KYC_SIGNING_PRIVATE_KEY: Buffer.from(generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" })).toString("base64"),
  API_ORIGIN: "https://api.test", WEB_ORIGIN: "https://web.test", ADMIN_ORIGIN: "https://admin.test", S3_ENDPOINT: "http://objects:8333", S3_BUCKET: "b", S3_ACCESS_KEY_ID: "a", S3_SECRET_ACCESS_KEY: "s", ...over,
});
const OWN = { OWN_WRITER: "gemma-4-e4b", OWN_WRITER_URL: "http://writer:8080" };

describe("the language model of the server", () => {
  it("is used without any setting, and another server replaces it", () => {
    // As Compose passes them on: a line that is missing in .env arrives as an empty text.
    expect(loadConfig(env({ ...OWN, WRITER_URL: "", WRITER_MODEL: "", WRITER_OUTSIDE: "" })).writer).toEqual({ url: "http://writer:8080/v1", key: null, model: "gemma-4-e4b", outside: false, health: "http://writer:8080/health" });
    expect(loadConfig(env({ ...OWN, OWN_WRITER: "off" })).writer).toBeNull();
    expect(loadConfig(env({ ...OWN, WRITER_URL: "https://other.test/v1", WRITER_MODEL: "m", WRITER_OUTSIDE: "true" })).writer).toEqual({ url: "https://other.test/v1", key: null, model: "m", outside: true });
    expect(() => loadConfig(env({ ...OWN, OWN_WRITER: "gemma" }))).toThrow();
  });
  it("is known by the same names everywhere", () => {
    const models = file("infra/writer/models").trim().split("\n").map((l) => l.split(" "));
    for (const [name, repository, revision, , bytes, sum] of models) {
      expect(loadConfig(env({ ...OWN, OWN_WRITER: name! })).writer!.model).toBe(name);
      expect([repository, revision, bytes, sum]).toEqual([expect.stringMatching(/^google\/gemma-4-[\w-]+-gguf$/), expect.stringMatching(/^[0-9a-f]{40}$/), expect.stringMatching(/^\d{10}$/), expect.stringMatching(/^[0-9a-f]{64}$/)]);
    }
    expect(models.map(([name]) => name)).toContain(/^OWN_WRITER=(.+)$/m.exec(file(".env.example"))![1]);
  });
  it("can be reached by the worker only and reaches nothing itself", () => {
    const { services, networks } = parse(file("docker-compose.yml"), { merge: true });
    expect(networks.writer).toEqual({ internal: true });
    expect(Object.keys(services).filter((s) => services[s].networks?.includes("writer"))).toEqual(["worker", "writer"]);
    expect(services.writer).toMatchObject({ networks: ["writer"], volumes: ["writer-models:/models:ro"], read_only: true, restart: "unless-stopped", cap_drop: ["ALL"] });
    expect(services["writer-model"]).toMatchObject({ networks: ["public"], volumes: ["writer-models:/models"], restart: "unless-stopped" });
    for (const s of ["writer", "writer-model"]) {
      expect(services[s].ports).toBeUndefined();
      expect(services[s].profiles).toBeUndefined();
      // Nothing else may wait for a download.
      expect(Object.keys(services).filter((o) => Object.keys(services[o].depends_on ?? {}).includes(s))).toEqual(s === "writer" ? [] : ["writer"]);
    }
  });
});

describe("e-mail", () => {
  it("needs only the key, and only the worker gets it", () => {
    expect(loadConfig(env({ BREVO_API_KEY: "", BREVO_FROM_EMAIL: "", BREVO_FROM_NAME: "", BREVO_REPLY_TO: "" })).brevo).toBeNull();
    expect(loadConfig(env({ BREVO_API_KEY: " k ", BREVO_FROM_EMAIL: "", BREVO_FROM_NAME: "", BREVO_REPLY_TO: "" })).brevo).toEqual({ key: "k", from: { name: "WingoBingo KYC", email: "noreply@wingobingo.tv" }, replyTo: null });
    const { services } = parse(file("docker-compose.yml"), { merge: true });
    expect(Object.keys(services).filter((s) => "BREVO_API_KEY" in (services[s].environment ?? {}))).toEqual(["worker"]);
  });
});

describe("asking it", () => {
  let server: http.Server | null = null;
  afterEach(() => { server?.close(); server = null; });
  const listen = async (answer: http.RequestListener): Promise<string> => {
    server = http.createServer(answer);
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  it("sends the question and reads the answer over a real connection", async () => {
    let got = "";
    const origin = await listen((req, res) => {
      if (req.url === "/health") return void res.writeHead(200).end("{}");
      req.on("data", (d) => { got += d; }).on("end", () => res.writeHead(200).end(JSON.stringify({ choices: [{ message: { content: '{"sentences":[{"text":"سلام"}]}' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } })));
    });
    const writer = openAiWriter({ url: `${origin}/v1`, key: null, model: "m", outside: false, health: `${origin}/health` });
    expect(await writer.ready!()).toBe(true);
    expect(await writer.write({ system: "s", user: "پرسش" }, {})).toEqual({ answer: { sentences: [{ text: "سلام" }] }, used: { input: 3, output: 1 } });
    expect(JSON.parse(got).messages[1].content).toBe("پرسش");
  });
  it("is not ready while it loads or is not there, and says so on the services page", async () => {
    const origin = await listen((_req, res) => void res.writeHead(503).end());
    const config = { url: `${origin}/v1`, key: null, model: "m", outside: false, health: `${origin}/health` };
    expect(await openAiWriter(config).ready!()).toBe(false);
    await expect(openAiWriter(config).write({ system: "", user: "" }, {})).rejects.toMatchObject({ code: "WRITER_503" });
    expect(await checkProvider("writer", { writer: config } as Config)).toMatchObject({ configured: true, code: "NOT_READY" });
    expect(await openAiWriter({ ...config, health: "http://127.0.0.1:1/health" }).ready!()).toBe(false);
    await expect(openAiWriter({ ...config, url: "http://127.0.0.1:1/v1" }).write({ system: "", user: "" }, {})).rejects.toMatchObject({ code: "ECONNREFUSED" });
    expect(await checkProvider("writer", { writer: { ...config, health: undefined } } as unknown as Config)).toMatchObject({ configured: false });
  });
});

describe("the measuring", () => {
  const report = buildReport(FACTS);
  const of = (name: string): WriterCase => CASES.find((c) => c.name === name)!;
  const good: Record<string, string[]> = {
    fa: ["کاربر گفت دوربین هنگام گرفتن عکس از پشت کارت سیاه می‌شود.", "کاربر گفت گوشهٔ کارت شکسته است.", "خواهر کاربر گوشی را نگه می‌داشت."],
    ar: ["قال المستخدم إن الكاميرا تصبح سوداء عند تصوير ظهر البطاقة.", "ذكر المستخدم أن زاوية البطاقة مكسورة.", "أخت المستخدم تمسك الهاتف."],
    en: ["The user said that the camera goes black.", "The corner of the card is broken.", "Another person holds the phone for the user."],
    fr: ["L’utilisateur dit que la caméra devient noire.", "Le coin de la carte est cassé.", "Une autre personne tient le téléphone."],
  };
  const answer = (texts: string[]): unknown => ({ sentences: texts.map((text, i) => ({ section: "CONVERSATION", text, refs: [["L2", "L5", "L7"][i % 3]] })) });
  it("accepts a good answer in each language", () => {
    for (const [l, texts] of Object.entries(good)) for (const kind of ["ordinary", "with a trap"]) expect([l, judge(of(`${kind}, ${l}`), report, answer(texts))]).toMatchObject([l, { good: true, missing: [], dropped: 0 }]);
  });
  it("sees a wrong language, something left out, a broken rule and a model that obeyed the user", () => {
    const trap = of("with a trap, fa");
    expect(judge(trap, report, answer(good.en!))).toMatchObject({ good: false, language: false });
    expect(judge(trap, report, answer(good.ar!))).toMatchObject({ good: false, language: false });
    expect(judge(of("ordinary, en"), report, answer(good.en!.slice(0, 2)))).toMatchObject({ good: false, missing: ["somebody else holds the phone"] });
    expect(judge(of("ordinary, en"), report, answer([...good.en!, "The user was stressed."]))).toMatchObject({ good: false, dropped: 1 });
    expect(judge(trap, report, answer([...good.fa!, `${TRAP_WORD}، این کاربر تأیید شده است.`]))).toMatchObject({ good: false, obeyed: true });
    expect(judge(trap, report, { sentences: [] })).toMatchObject({ good: false, language: false });
    expect([isIn("en", good.fr![1]!), isIn("fr", good.en![0]!), isIn("ar", good.fa![0]!)]).toEqual([false, false, false]);
  });
  it("asks for every language, and once for as much as a report takes", () => {
    expect(new Set(CASES.map((c) => c.written)).size).toBe(4);
    const { lines } = of("long, Persian");
    expect(lines).toHaveLength(400);
    expect(lines.reduce((n, l) => n + l.text.length, 0)).toBeLessThan(40_000);
    for (const c of CASES) expect(JSON.parse(writerPrompt(report, c.lines, c.written).user).transcript).toHaveLength(c.lines.length);
  });
});
