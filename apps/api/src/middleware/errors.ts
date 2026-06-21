import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { SignalBridgeError, errorResponse } from "@signalbridge/shared";

export function registerErrorHandler(app: FastifyInstance) {
  app.setNotFoundHandler((request, reply) => {
    reply
      .code(404)
      .send(errorResponse("resource_not_found", "The requested resource was not found.", request.id));
  });

  app.setErrorHandler((error: FastifyError | Error, request: FastifyRequest, reply: FastifyReply) => {
    if (error instanceof SignalBridgeError) {
      if (error.code === "rate_limit_exceeded") {
        const reset = typeof error.details.reset === "number" ? error.details.reset : Math.floor(Date.now() / 1000) + 60;
        const limit = typeof error.details.limit === "number" ? error.details.limit : 0;
        const remaining = typeof error.details.remaining === "number" ? error.details.remaining : 0;
        reply.header("X-RateLimit-Limit", String(limit));
        reply.header("X-RateLimit-Remaining", String(remaining));
        reply.header("X-RateLimit-Reset", String(reset));
        reply.header("Retry-After", String(Math.max(1, reset - Math.floor(Date.now() / 1000))));
      }
      reply.code(error.statusCode).send(errorResponse(error.code, error.message, request.id, error.details));
      return;
    }
    if (error instanceof ZodError) {
      reply.code(400).send(
        errorResponse("invalid_request", "Request validation failed.", request.id, {
          issues: error.issues
        })
      );
      return;
    }
    request.log.error({ err: error }, "Unhandled API error");
    reply.code(500).send(errorResponse("internal_error", "Internal server error.", request.id));
  });
}
