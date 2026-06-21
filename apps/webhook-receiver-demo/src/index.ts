import Fastify from "fastify";
import { pinoOptions } from "@signalbridge/logging";
import { requestId } from "@signalbridge/shared";
import { getEnv } from "./config/env";
import { registerReceiverRoutes } from "./routes/index";

const env = getEnv();
const app = Fastify({
  logger: pinoOptions("webhook-receiver-demo", env.LOG_LEVEL),
  genReqId: () => requestId()
});

app.get("/healthz", async () => ({ ok: true, service: "webhook-receiver-demo" }));
await registerReceiverRoutes(app);

const shutdown = async () => {
  await app.close();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

await app.listen({ port: env.WEBHOOK_RECEIVER_PORT, host: "0.0.0.0" });
