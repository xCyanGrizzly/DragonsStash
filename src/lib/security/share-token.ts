import { createHash, randomBytes } from "node:crypto";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** 32 random bytes, base64url without padding (43 chars). Shown to the owner once. */
export function generateShareToken(): string {
  return randomBytes(32).toString("base64url");
}

/** What the database stores and looks up. */
export function hashShareToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function isWellFormedShareToken(v: unknown): v is string {
  return typeof v === "string" && TOKEN_RE.test(v);
}
