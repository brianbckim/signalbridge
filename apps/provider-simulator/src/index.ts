import Fastify from "fastify";
import { pinoOptions } from "@signalbridge/logging";
import { metricsContentType, metricsText } from "@signalbridge/metrics";
import { requestId } from "@signalbridge/shared";
import { getEnv } from "./config/env";
import { startTracing, stopTracing } from "./observability/tracing";
import { registerProviderRoutes } from "./routes/provider";

startTracing("signalbridge-provider-simulator");

const env = getEnv();
const app = Fastify({
  logger: pinoOptions("provider-simulator", env.LOG_LEVEL),
  genReqId: () => requestId()
});

app.get("/healthz", async () => ({ ok: true, service: "provider-simulator" }));
app.get("/metrics", async (_request, reply) => {
  reply.header("Content-Type", metricsContentType());
  return metricsText();
});

await registerProviderRoutes(app);

const shutdown = async () => {
  await app.close();
  await stopTracing();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

await app.listen({ port: env.PROVIDER_PORT, host: "0.0.0.0" });
