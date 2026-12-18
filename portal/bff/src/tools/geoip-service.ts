// GeoIP lookup service (EPIC-040 SPEC §3.5, §6; T-0787).
// Answers from an injected IP-range database. The portal ships no GeoIP data
// (T-1001 removed a hard-coded table of ~30 well-known networks that read like a
// real database): until a licensed source is configured, the route answers 501
// and the tool stays out of the nav. Lookups are cached in memory; the service is
// read-only and has no tenant write path.

export interface GeoIpRecord {
  readonly network: string;
  readonly country: string;
  readonly countryName: string;
  readonly region: string;
  readonly city: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly isp: string;
  readonly organization: string;
}

export interface GeoIpLookupResult {
  readonly ip: string;
  readonly version: 4 | 6;
  readonly country: string;
  readonly countryName: string;
  readonly region: string;
  readonly city: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly isp: string;
  readonly organization: string;
  readonly source: "database" | "cache";
}

export class GeoIpInvalidAddressError extends Error {
  readonly code = "geoip.invalid_address";
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "GeoIpInvalidAddressError";
  }
}

export class GeoIpNotFoundError extends Error {
  readonly code = "geoip.not_found";
  readonly status = 404;

  constructor(message: string) {
    super(message);
    this.name = "GeoIpNotFoundError";
  }
}

export interface GeoIpService {
  lookup(ip: string): Promise<GeoIpLookupResult>;
}

export interface GeoIpServiceOptions {
  /** The configured GeoIP source. Required: there is no built-in fallback table. */
  readonly database: readonly GeoIpRecord[];
}

interface ParsedIp {
  readonly version: 4 | 6;
  readonly value: bigint;
}

interface ParsedNetwork {
  readonly value: bigint;
  readonly prefixBits: number;
}

export function parseIpAddress(input: string): ParsedIp | null {
  const trimmed = input.trim();
  if (trimmed.length === 0) return null;
  const ipv4 = parseIpv4(trimmed);
  if (ipv4 !== null) return ipv4;
  return parseIpv6(trimmed);
}

function parseIpv4(input: string): ParsedIp | null {
  const parts = input.split(".");
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith("0")) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8n) | BigInt(octet);
  }
  return { version: 4, value };
}

function parseIpv6(input: string): ParsedIp | null {
  let text = input;
  let embeddedIpv4: bigint | null = null;
  const lastColon = text.lastIndexOf(":");
  if (lastColon !== -1 && text.slice(lastColon + 1).includes(".")) {
    const parsed = parseIpv4(text.slice(lastColon + 1));
    if (parsed === null) return null;
    embeddedIpv4 = parsed.value;
    text = `${text.slice(0, lastColon)}:0:0`;
  }

  const parts = text.split("::");
  if (parts.length > 2) return null;

  const parseGroups = (value: string): number[] | null => {
    if (value === "") return [];
    const groups: number[] = [];
    for (const group of value.split(":")) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return null;
      groups.push(parseInt(group, 16));
    }
    return groups;
  };

  const head = parseGroups(parts[0]!);
  if (head === null) return null;
  const tail = parts.length === 2 ? parseGroups(parts[1]!) : [];
  if (tail === null) return null;

  let hextets: number[];
  if (parts.length === 2) {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    hextets = [...head, ...Array.from({ length: missing }, () => 0), ...tail];
  } else {
    if (head.length !== 8) return null;
    hextets = head;
  }

  if (embeddedIpv4 !== null) {
    if (hextets.length !== 8) return null;
    hextets = [
      ...hextets.slice(0, 6),
      Number((embeddedIpv4 >> 16n) & 0xffffn),
      Number(embeddedIpv4 & 0xffffn),
    ];
  }

  let value = 0n;
  for (const hextet of hextets) value = (value << 16n) | BigInt(hextet);
  return { version: 6, value };
}

function parseNetwork(network: string): ParsedNetwork | null {
  const [cidr, prefixText] = network.split("/");
  if (cidr === undefined || prefixText === undefined) return null;
  const prefixBits = Number(prefixText);
  if (!Number.isInteger(prefixBits) || prefixBits < 0) return null;
  const parsed = parseIpAddress(cidr);
  if (parsed === null) return null;
  const maxBits = parsed.version === 6 ? 128 : 32;
  if (prefixBits > maxBits) return null;
  return { value: parsed.value, prefixBits };
}

function networkContains(record: GeoIpRecord, parsed: ParsedIp): boolean {
  const network = parseNetwork(record.network);
  if (network === null) return false;
  if (network.prefixBits === 0) return true;
  const totalBits = parsed.version === 6 ? 128 : 32;
  const shift = BigInt(totalBits - network.prefixBits);
  return parsed.value >> shift === network.value >> shift;
}

export function createGeoIpService(options: GeoIpServiceOptions): GeoIpService {
  const database = options.database;
  const cache = new Map<string, GeoIpLookupResult>();

  return {
    async lookup(ip: string): Promise<GeoIpLookupResult> {
      const key = ip.trim().toLowerCase();
      const cached = cache.get(key);
      if (cached !== undefined) {
        return { ...cached, source: "cache" };
      }

      const parsed = parseIpAddress(key);
      if (parsed === null) {
        throw new GeoIpInvalidAddressError(`invalid IP address: ${key}`);
      }

      const record = database.find((entry) => networkContains(entry, parsed));
      if (record === undefined) {
        throw new GeoIpNotFoundError(`no GeoIP record for ${key} in the configured database`);
      }

      const result: GeoIpLookupResult = {
        ip: key,
        version: parsed.version,
        country: record.country,
        countryName: record.countryName,
        region: record.region,
        city: record.city,
        latitude: record.latitude,
        longitude: record.longitude,
        isp: record.isp,
        organization: record.organization,
        source: "database",
      };
      cache.set(key, result);
      return result;
    },
  };
}
