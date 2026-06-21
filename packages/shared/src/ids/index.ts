import { ulid } from "ulid";

export type IdPrefix =
  | "usr"
  | "ws"
  | "mem"
  | "key"
  | "tmpl"
  | "msg"
  | "evt"
  | "att"
  | "idem"
  | "out"
  | "wh"
  | "whd"
  | "sup"
  | "aud"
  | "pevt"
  | "hb";

export function makeId(prefix: IdPrefix): string {
  return `${prefix}_${ulid().toLowerCase()}`;
}

export function requestId(): string {
  return `req_${ulid().toLowerCase()}`;
}
