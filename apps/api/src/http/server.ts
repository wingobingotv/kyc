import Hapi, { type Server } from "@hapi/hapi";
import { ApiError, type App } from "../core/app.js";
import { register } from "./route.js";
import { routes } from "./routes.js";

export async function buildServer(app: App): Promise<Server> {
  const server = Hapi.server({
    host: app.config.host,
    port: app.config.port,
    // Cookies are read by our own code; hapi must not reject a request because of another site's cookie.
    state: { strictHeader: false, ignoreErrors: true },
    routes: {
      state: { parse: false, failAction: "ignore" },
      cors: { origin: [app.config.webOrigin, app.config.adminOrigin], credentials: true, additionalHeaders: ["X-KYC-CSRF"], maxAge: 600 },
      security: { hsts: { maxAge: 31_536_000, includeSubDomains: true }, xframe: "deny", noSniff: true, referrer: "no-referrer" },
      cache: { otherwise: "no-store" },
    },
  });

  // The address of the client as our own nginx saw it. The API port is not reachable any other way.
  server.ext("onRequest", (request, h) => {
    const real = request.headers["x-real-ip"];
    // hapi has only a getter for this, so an assignment throws. An own property takes its place.
    if (typeof real === "string" && /^[\da-fA-F.:]{3,45}$/.test(real)) Object.defineProperty(request.info, "remoteAddress", { value: real });
    return h.continue;
  });

  server.ext("onPreResponse", (request, h) => {
    const { response } = request;
    if (!("isBoom" in response) || !response.isBoom) {
      if ("header" in response) response.header("x-request-id", request.info.id);
      return h.continue;
    }
    const known = response as unknown;
    const err = known instanceof ApiError ? known : null;
    const status = err?.status ?? response.output.statusCode;
    const code = err?.code ?? ({ 404: "NOT_FOUND", 413: "FILE_TOO_LARGE", 400: "VALIDATION_FAILED" } as Record<number, string>)[status] ?? "INTERNAL_ERROR";
    if (status >= 500) app.log.error({ request_id: request.info.id, route: request.route.path, error: response.name, stack: response.stack }, "request failed");
    const reply = h.response({ error: { code, message: err?.message ?? (status >= 500 ? "Something went wrong on our side." : "The request is not valid."), request_id: request.info.id, details: err?.details ?? [] } });
    if (status === 429) reply.header("retry-after", "60");
    return reply.code(status).header("x-request-id", request.info.id);
  });

  // Route pattern, never the address itself: it can hold a token or a user id.
  server.events.on("response", (request) => {
    if (request.route.path.startsWith("/v1")) {
      const status = "statusCode" in request.response ? request.response.statusCode : 0;
      app.log.info({ request_id: request.info.id, method: request.method, route: request.route.path, status, ms: Date.now() - request.info.received }, "request");
    }
  });

  server.route([
    { method: "GET", path: "/healthz", handler: () => ({ ok: true }) },
    { method: "GET", path: "/readyz", handler: async () => { await app.db.$queryRaw`select 1`; return { ok: true }; } },
  ]);
  register(app, server, routes(app));
  return server;
}
