// Cryptographic token and credential helpers for the First-Party Portal Agent (EPIC-048).
// Plaintext enrolment tokens and per-device secrets are never stored; only SHA-256 hashes persist.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const AGENT_ENROLMENT_TOKEN_PREFIX = "agtok_";
export const AGENT_SECRET_PREFIX = "agsec_";

export function hashAgentCredential(plaintext: string): string {
  return createHash("sha256").update(plaintext, "utf8").digest("hex");
}

export function generateEnrolmentToken(): { plaintext: string; hash: string } {
  const plaintext = `${AGENT_ENROLMENT_TOKEN_PREFIX}${randomBytes(24).toString("base64url")}`;
  return { plaintext, hash: hashAgentCredential(plaintext) };
}

export function generateAgentSecret(): { plaintext: string; hash: string } {
  const plaintext = `${AGENT_SECRET_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { plaintext, hash: hashAgentCredential(plaintext) };
}

export function verifyHashConstantTime(expectedHex: string, candidatePlaintext: string): boolean {
  const actualHex = hashAgentCredential(candidatePlaintext);
  const a = Buffer.from(expectedHex, "hex");
  const b = Buffer.from(actualHex, "hex");
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}
