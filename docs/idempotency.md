# Idempotency

Idempotency prevents duplicate notifications when clients retry `POST /v1/messages`.

## Scope

The scope is `workspace_id + method + path + Idempotency-Key`.

## Request Hash

The API canonicalizes the JSON body, then hashes `method + path + canonical_body`.

## Same Request

If the original request completed, SignalBridge returns the stored response with the original message ID.

## Conflict

If the same idempotency key is used with a different request hash, the API returns `409 idempotency_key_conflict`.

## In Progress

If the original request is still processing, the API returns `409 request_in_progress`.

## Expiration

Keys expire after 24 hours by default.

## Provider Retry Idempotency

The API idempotency model above protects client message creation. Provider delivery has a separate boundary: the delivery worker sends the notification ID as the provider idempotency key for every retry attempt. That keeps retries tied to the same provider-side operation instead of changing the key on each attempt.
