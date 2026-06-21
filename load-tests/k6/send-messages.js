import http from "k6/http";
import { check, sleep } from "k6";

function positiveNumber(name, fallback) {
  const value = Number(__ENV[name] || fallback);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number`);
  }
  return value;
}

const vus = positiveNumber("SIGNALBRIDGE_LOAD_VUS", 2);
const sleepSeconds = positiveNumber("SIGNALBRIDGE_LOAD_SLEEP_SECONDS", 2);

export const options = {
  vus,
  duration: __ENV.SIGNALBRIDGE_LOAD_DURATION || "1m",
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<1000"]
  }
};

const apiKey = __ENV.SIGNALBRIDGE_API_KEY;
const templateId = __ENV.SIGNALBRIDGE_TEMPLATE_ID;
const baseUrl = __ENV.SIGNALBRIDGE_BASE_URL || "http://localhost:3000";
const runId = __ENV.SIGNALBRIDGE_LOAD_RUN_ID || String(Date.now());

if (!apiKey) {
  throw new Error("SIGNALBRIDGE_API_KEY is required");
}

if (!templateId) {
  throw new Error("SIGNALBRIDGE_TEMPLATE_ID is required");
}

export default function () {
  const id = `${runId}-${__VU}-${__ITER}`;
  const response = http.post(
    `${baseUrl}/v1/messages`,
    JSON.stringify({
      channel: "email",
      to: "success@example.com",
      template_id: templateId,
      template_data: { name: "Load", order_id: id },
      metadata: { load_id: id, load_run_id: runId }
    }),
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "Idempotency-Key": `load-${id}`
      }
    }
  );
  check(response, { "accepted": (res) => res.status === 202 });
  sleep(sleepSeconds);
}
