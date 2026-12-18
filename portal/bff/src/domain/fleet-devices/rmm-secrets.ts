// RMM connection secret namespace, vendor credential validation and vendor host
// allow-list (T-0996 / audit PLAN-C-01).
//
// Invariants:
// - Every RMM connection reads exactly one keystore entry, `rmm/<connectionId>`,
//   minted by the server. Clients never supply or see other references, so a
//   connection can never be pointed at another tenant's app secret or at the
//   MeshCentral login-token key.
// - Stored material must be a JSON object with the vendor's credential fields.
//   A non-JSON value is never sent anywhere as a bearer token.
// - Base URLs must be https:// without embedded credentials. Hosts outside the
//   vendor's own domains need an admin-only override permission.
import type { RmmConnectionRecord, RmmVendor } from "@m365-assess/contracts/fleet-devices";

export const RMM_SECRET_NAMESPACE = "rmm/";
const MAX_SECRET_BYTES = 8 * 1024;
const MAX_FIELD_LENGTH = 4096;

/** The only keystore reference an RMM connection may use. */
export function rmmConnectionSecretRef(connectionId: string): string {
  return `${RMM_SECRET_NAMESPACE}${connectionId}`;
}

export function isOwnRmmSecretRef(connection: Pick<RmmConnectionRecord, "id" | "secretRef">): boolean {
  return connection.secretRef === rmmConnectionSecretRef(connection.id);
}

/**
 * Vendor SaaS domains. A host matches when it equals a suffix or is a subdomain of it.
 * ConnectWise Automate is often self-hosted, so on-premises servers need the admin override.
 */
export const RMM_VENDOR_HOST_SUFFIXES: Readonly<Record<RmmVendor, readonly string[]>> = Object.freeze({
  ninjaone: Object.freeze(["ninjarmm.com", "ninjaone.com"]),
  automate: Object.freeze(["hostedrmm.com"]),
  auvik: Object.freeze(["auvik.com"]),
});

export class RmmUrlError extends Error {}

/** Parses an RMM base URL: https only, no embedded credentials, no query or fragment. */
export function parseRmmBaseUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new RmmUrlError("baseUrl must be a valid https:// URL");
  }
  if (parsed.protocol !== "https:") {
    throw new RmmUrlError("baseUrl must use https://");
  }
  if (parsed.username || parsed.password) {
    throw new RmmUrlError("baseUrl must not contain embedded credentials");
  }
  if (parsed.search || parsed.hash) {
    throw new RmmUrlError("baseUrl must not contain a query string or fragment");
  }
  return parsed;
}

export function isVendorAllowListedHost(vendor: RmmVendor, url: URL): boolean {
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  return RMM_VENDOR_HOST_SUFFIXES[vendor].some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

/** Required credential shapes per vendor; at least one alternative must be fully present. */
const VENDOR_SECRET_SHAPES: Readonly<Record<RmmVendor, readonly (readonly string[])[]>> = Object.freeze({
  ninjaone: [["clientId", "clientSecret"], ["accessToken"]],
  automate: [["clientId", "username", "password"], ["clientId", "token"]],
  auvik: [["username", "apiKey"]],
});

const ALLOWED_SECRET_FIELDS: Readonly<Record<RmmVendor, readonly string[]>> = Object.freeze({
  ninjaone: ["clientId", "clientSecret", "accessToken", "scope"],
  automate: ["clientId", "username", "password", "token"],
  auvik: ["username", "apiKey"],
});

export function describeVendorSecretShape(vendor: RmmVendor): string {
  return VENDOR_SECRET_SHAPES[vendor].map((alt) => `{ ${alt.join(", ")} }`).join(" or ");
}

export class RmmSecretError extends Error {}

/**
 * Validates operator-supplied credential material for a vendor and returns the
 * canonical JSON to store. Never includes values in error messages.
 */
export function normalizeRmmSecret(vendor: RmmVendor, input: unknown): string {
  let value = input;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      throw new RmmSecretError(`secret must be a JSON object: ${describeVendorSecretShape(vendor)}`);
    }
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new RmmSecretError(`secret must be a JSON object: ${describeVendorSecretShape(vendor)}`);
  }
  const record = value as Record<string, unknown>;
  const allowed = ALLOWED_SECRET_FIELDS[vendor];
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(record)) {
    if (raw === undefined || raw === null || raw === "") continue;
    if (!allowed.includes(key)) {
      throw new RmmSecretError(`secret field '${key}' is not used by ${vendor}; allowed: ${allowed.join(", ")}`);
    }
    if (typeof raw !== "string" || raw.trim().length === 0 || raw.length > MAX_FIELD_LENGTH) {
      throw new RmmSecretError(`secret field '${key}' must be a non-empty string`);
    }
    out[key] = raw.trim();
  }
  const satisfied = VENDOR_SECRET_SHAPES[vendor].some((alt) => alt.every((k) => typeof out[k] === "string"));
  if (!satisfied) {
    throw new RmmSecretError(`${vendor} secret must provide ${describeVendorSecretShape(vendor)}`);
  }
  const serialized = JSON.stringify(out);
  if (Buffer.byteLength(serialized, "utf8") > MAX_SECRET_BYTES) {
    throw new RmmSecretError("secret payload is too large");
  }
  return serialized;
}
