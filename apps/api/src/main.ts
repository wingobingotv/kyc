import { bootstrap } from "./bootstrap.js";
import { buildServer } from "./http/server.js";

const app = bootstrap("kyc-api");
const server = await buildServer(app);
await server.start();
app.log.info({ port: app.config.port }, "started");

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    void server.stop({ timeout: 10_000 }).then(() => app.db.$disconnect()).then(() => process.exit(0));
  });
}
