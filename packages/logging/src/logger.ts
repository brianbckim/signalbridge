import pino from "pino";
import { redactionPaths } from "./redaction";

export function createLogger(service: string, level = process.env.LOG_LEVEL ?? "info") {
  return pino(pinoOptions(service, level));
}

export function pinoOptions(service: string, level = process.env.LOG_LEVEL ?? "info") {
  return {
    name: service,
    level,
    redact: {
      paths: redactionPaths,
      censor: "[redacted]"
    },
    base: {
      service
    },
    timestamp: pino.stdTimeFunctions.isoTime
  };
}
