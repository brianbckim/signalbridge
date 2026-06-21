import { getEnv } from "./config/env";
import { buildApp } from "./app";
import { startTracing, stopTracing } from "./observability/tracing";

startTracing("signalbridge-api");

const env = getEnv();
const app = await buildApp();

const shutdown = async () => {
  await app.close();
  await stopTracing();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

await app.listen({ port: env.PORT, host: "0.0.0.0" });
