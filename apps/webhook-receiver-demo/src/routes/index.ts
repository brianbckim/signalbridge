import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { verifySignalBridgeWebhook } from "../verifier/index";

const events: Array<{ received_at: string; headers: Record<string, string | undefined>; body: unknown }> = [];
let mode: "success" | "fail" = "success";

export async function registerReceiverRoutes(app: FastifyInstance) {
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => {
    done(null, body);
  });

  app.post("/webhooks/signalbridge", async (request, reply) => {
    const rawBody = typeof request.body === "string" ? request.body : JSON.stringify(request.body ?? {});
    const secret = process.env.WEBHOOK_RECEIVER_SECRET;
    const verification = verifySignalBridgeWebhook({
      secret,
      timestamp: request.headers["signalbridge-timestamp"]?.toString(),
      signature: request.headers["signalbridge-signature"]?.toString(),
      rawBody
    });
    if (!verification.ok) {
      reply.code(401);
      return { ok: false, error: "webhook_signature_invalid", reason: verification.reason };
    }
    const parsed = z.record(z.unknown()).parse(JSON.parse(rawBody));
    events.push({
      received_at: new Date().toISOString(),
      headers: {
        event_id: request.headers["signalbridge-event-id"]?.toString(),
        timestamp: request.headers["signalbridge-timestamp"]?.toString(),
        signature: request.headers["signalbridge-signature"]?.toString()
      },
      body: parsed
    });
    if (mode === "fail") {
      reply.code(500);
      return { ok: false, mode };
    }
    return { ok: true, mode };
  });

  app.get("/events", async () => ({ data: events.slice().reverse() }));
  app.post("/mode/success", async () => {
    mode = "success";
    return { mode };
  });
  app.post("/mode/fail", async () => {
    mode = "fail";
    return { mode };
  });
}
