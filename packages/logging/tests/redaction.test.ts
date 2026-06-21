import { Writable } from "node:stream";
import pino from "pino";
import { describe, expect, it } from "vitest";
import { pinoOptions } from "../src/logger";

describe("logger redaction", () => {
  it("redacts secrets and common PII fields", () => {
    let output = "";
    const sink = new Writable({
      write(chunk, _encoding, callback) {
        output += chunk.toString("utf8");
        callback();
      }
    });
    const logger = pino(pinoOptions("redaction-test", "info"), sink);

    logger.info(
      {
        req: { headers: { authorization: "Bearer sb_test_secret", cookie: "sb_session=secret" } },
        raw_key: "sb_test_raw_key",
        secret: "whsec_secret",
        email: "person@example.com",
        recipient: "success@example.com",
        nested: { to: "customer@example.com", recipient: "other@example.com" },
        rendered_body: "Hello private body"
      },
      "redaction check"
    );

    expect(output).toContain("[redacted]");
    for (const value of [
      "sb_test_secret",
      "sb_session=secret",
      "sb_test_raw_key",
      "whsec_secret",
      "person@example.com",
      "success@example.com",
      "customer@example.com",
      "other@example.com",
      "Hello private body"
    ]) {
      expect(output).not.toContain(value);
    }
  });
});
