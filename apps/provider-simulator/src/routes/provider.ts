import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { counters, histograms } from "@signalbridge/metrics";
import { getEnv } from "../config/env";
import { sendCallback } from "../callbacks/index";
import { incrementAttempt, listScenarios, providerMessageIdFor, scenarioForRecipient, setScenario, type Scenario } from "../scenarios/index";

const sendSchema = z.object({
  to: z.string().email(),
  subject: z.string(),
  body: z.string(),
  metadata: z.record(z.unknown()).default({}),
  callback_url: z.string().url(),
  idempotency_key: z.string()
});

const adminScenarioSchema = z.object({
  recipient: z.string().email(),
  scenario: z.enum(["success", "bounce", "invalid", "timeout", "flaky", "slow", "duplicate", "outoforder", "never"])
});

function accepted(providerMessageId: string) {
  return { provider_message_id: providerMessageId, status: "accepted" };
}

export async function registerProviderRoutes(app: FastifyInstance) {
  app.post("/provider/send-email", async (request, reply) => {
    const started = process.hrtime.bigint();
    counters.providerRequests.inc();
    const body = sendSchema.parse(request.body);
    const scenario = scenarioForRecipient(body.to);
    const providerMessageId = providerMessageIdFor(body.idempotency_key);

    if (scenario === "invalid") {
      counters.providerErrors.inc();
      reply.code(400);
      return { error_code: "invalid_recipient", message: "Recipient is invalid." };
    }

    if (scenario === "timeout") {
      counters.providerTimeouts.inc();
      await new Promise((resolve) => setTimeout(resolve, 6000));
      return accepted(providerMessageId);
    }

    if (scenario === "flaky") {
      const attempt = incrementAttempt(body.idempotency_key);
      if (attempt < 3) {
        counters.providerErrors.inc();
        reply.code(503);
        return { error_code: "simulated_transient", message: "Transient provider failure." };
      }
    }

    if (scenario !== "never") {
      if (scenario === "outoforder") {
        await sendCallback({
          callbackUrl: body.callback_url,
          providerMessageId,
          type: "delivered",
          delayMs: 50,
          payload: { scenario }
        });
        await sendCallback({
          callbackUrl: body.callback_url,
          providerMessageId,
          type: "provider_accepted",
          delayMs: 250,
          payload: { scenario }
        });
      } else {
        await sendCallback({
          callbackUrl: body.callback_url,
          providerMessageId,
          type: "provider_accepted",
          delayMs: 50,
          payload: { scenario }
        });
      }
    }

    if (scenario === "bounce") {
      await sendCallback({
        callbackUrl: body.callback_url,
        providerMessageId,
        type: "bounced",
        delayMs: 250,
        payload: { reason: "mailbox_unavailable", scenario }
      });
    } else if (scenario === "slow") {
      await sendCallback({
        callbackUrl: body.callback_url,
        providerMessageId,
        type: "delivered",
        delayMs: 5000,
        payload: { scenario }
      });
    } else if (scenario === "duplicate") {
      const duplicateEventId = `pevt_duplicate_${providerMessageId}`;
      await sendCallback({
        callbackUrl: body.callback_url,
        providerMessageId,
        providerEventId: duplicateEventId,
        type: "delivered",
        delayMs: 250,
        payload: { scenario }
      });
      await sendCallback({
        callbackUrl: body.callback_url,
        providerMessageId,
        providerEventId: duplicateEventId,
        type: "delivered",
        delayMs: 500,
        payload: { scenario, duplicate: true }
      });
    } else if (scenario === "success" || scenario === "flaky") {
      await sendCallback({
        callbackUrl: body.callback_url,
        providerMessageId,
        type: "delivered",
        delayMs: 500,
        payload: { scenario }
      });
    }

    histograms.providerLatency.observe(Number(process.hrtime.bigint() - started) / 1_000_000_000);
    return accepted(providerMessageId);
  });

  app.get("/admin/scenarios", async (request, reply) => {
    if (!requireAdminToken(request.headers.authorization, reply)) return { error: "unauthorized" };
    return listScenarios();
  });

  app.post("/admin/scenarios", async (request, reply) => {
    if (!requireAdminToken(request.headers.authorization, reply)) return { error: "unauthorized" };
    const body = adminScenarioSchema.parse(request.body);
    setScenario(body.recipient, body.scenario as Scenario);
    return listScenarios();
  });
}

function requireAdminToken(header: string | undefined, reply: { code: (statusCode: number) => unknown }) {
  const token = getEnv().PROVIDER_ADMIN_TOKEN;
  if (!token || header !== `Bearer ${token}`) {
    reply.code(401);
    return false;
  }
  return true;
}
