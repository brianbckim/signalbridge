import crypto from "k6/crypto";
import http from "k6/http";
import { check, sleep } from "k6";

function positiveNumber(name, fallback) {
  const value = Number(__ENV[name] || fallback);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number`);
  }
  return value;
}

export const options = {
  vus: positiveNumber("WEBHOOK_STRESS_VUS", 5),
  duration: __ENV.WEBHOOK_STRESS_DURATION || "1m",
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<1000"]
  }
};

const receiverUrl = __ENV.WEBHOOK_RECEIVER_URL || "http://localhost:4100/webhooks/signalbridge";
const webhookSecret = __ENV.WEBHOOK_RECEIVER_SECRET;
const runId = __ENV.WEBHOOK_STRESS_RUN_ID || String(Date.now());

if (!webhookSecret) {
  throw new Error("WEBHOOK_RECEIVER_SECRET is required");
}

export default function () {
  const eventId = `load-${runId}-${__VU}-${__ITER}`;
  const body = JSON.stringify({ id: eventId, type: "load.test", data: {} });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v1=${crypto.hmac("sha256", webhookSecret, `${timestamp}.${body}`, "hex")}`;
  const response = http.post(receiverUrl, body, {
    headers: {
      "Content-Type": "application/json",
      "SignalBridge-Event-Id": eventId,
      "SignalBridge-Timestamp": timestamp,
      "SignalBridge-Signature": signature
    }
  });
  check(response, { "receiver accepted signed local event": (res) => res.status === 200 });
  sleep(1);
}
