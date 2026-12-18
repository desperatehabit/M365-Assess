// Scoped External Exposure Probe (EPIC-047 §4, §9, §10).
//
// Strictly refuses any address not present in the tenant's operator-confirmed
// network_scope table, and any private, loopback, link-local or reserved target
// even when confirmed (T-0996 / PLAN-C-15). Uses a bounded list of common management/perimeter ports
// and supports injecting a custom tcpProbe function for fast, offline unit tests.
import { lookup } from "node:dns/promises";
import net from "node:net";
import type { NetworkScopeEntry } from "@m365-assess/contracts/network-posture";
import { AppError } from "../../errors.js";

export interface ProbePortSpec {
  readonly port: number;
  readonly service: string;
}

export const DEFAULT_EXPOSURE_PORTS: readonly ProbePortSpec[] = [
  { port: 22, service: "SSH" },
  { port: 23, service: "Telnet" },
  { port: 80, service: "HTTP" },
  { port: 443, service: "HTTPS" },
  { port: 3389, service: "RDP" },
  { port: 4433, service: "Management HTTPS (4433)" },
  { port: 8080, service: "HTTP Alt (8080)" },
  { port: 8443, service: "Management HTTPS (8443)" },
];

export type TcpProbeFn = (address: string, port: number, timeoutMs: number) => Promise<boolean>;

/** Resolves a scope hostname to every address it currently maps to. */
export type ResolveHostFn = (hostname: string) => Promise<readonly string[]>;

export async function defaultResolveHost(hostname: string): Promise<readonly string[]> {
  const results = await lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => r.address);
}

function ipv4ToInt(address: string): number {
  return address.split(".").reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;
}

function inIpv4Cidr(address: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(address) & mask) === (ipv4ToInt(base) & mask);
}

const NON_PUBLIC_IPV4: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8], // RFC 1918
  ["100.64.0.0", 10], // carrier-grade NAT (RFC 6598)
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local (includes cloud metadata endpoints)
  ["172.16.0.0", 12], // RFC 1918
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.168.0.0", 16], // RFC 1918
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved + broadcast
];

/**
 * True for addresses an external exposure probe must never touch: private (RFC 1918,
 * unique-local), loopback, link-local, CGNAT, multicast, unspecified and reserved ranges
 * (T-0996 / PLAN-C-15). Non-IP strings return false; callers resolve hostnames first.
 */
export function isNonPublicAddress(address: string): boolean {
  const raw = address.trim().replace(/^\[|\]$/g, "").toLowerCase();
  const kind = net.isIP(raw);
  if (kind === 4) {
    return NON_PUBLIC_IPV4.some(([base, bits]) => inIpv4Cidr(raw, base, bits));
  }
  if (kind === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(raw);
    if (mapped) return isNonPublicAddress(mapped[1]!);
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(raw);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1]!, 16);
      const lo = parseInt(mappedHex[2]!, 16);
      return isNonPublicAddress(`${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
    }
    if (raw === "::" || raw === "::1") return true;
    const firstHextet = parseInt(raw.split(":")[0] || "0", 16);
    if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
    if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((firstHextet & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local (deprecated)
    if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    return false;
  }
  return false;
}

function refuseNonPublic(target: string, resolved?: string): AppError {
  const detail = resolved && resolved !== target ? ` (resolves to ${resolved})` : "";
  return new AppError(
    "network.address_not_public",
    `Refused to probe '${target}'${detail}: private, loopback, link-local and reserved addresses are never probed`,
    403,
  );
}

/**
 * Returns the address to connect to for a scope entry. IP literals are checked directly;
 * hostnames are resolved once and every resolved address must be public. The probe then
 * connects to the checked address, so a DNS answer cannot change between check and use.
 */
async function resolvePublicTarget(target: string, resolveHost: ResolveHostFn): Promise<string> {
  const literal = target.replace(/^\[|\]$/g, "");
  if (net.isIP(literal) !== 0) {
    if (isNonPublicAddress(literal)) throw refuseNonPublic(target);
    return literal;
  }
  if (target === "localhost" || target.endsWith(".localhost") || target.endsWith(".local") || target.endsWith(".internal")) {
    throw refuseNonPublic(target);
  }
  let addresses: readonly string[];
  try {
    addresses = await resolveHost(target);
  } catch {
    throw new AppError("network.address_unresolvable", `Refused to probe '${target}': the hostname does not resolve`, 400);
  }
  if (addresses.length === 0) {
    throw new AppError("network.address_unresolvable", `Refused to probe '${target}': the hostname does not resolve`, 400);
  }
  for (const resolved of addresses) {
    if (net.isIP(resolved) === 0 || isNonPublicAddress(resolved)) throw refuseNonPublic(target, resolved);
  }
  return addresses[0]!;
}

export function defaultTcpProbe(address: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
    socket.connect(port, address);
  });
}

export interface ProbedExposureObservation {
  readonly address: string;
  readonly port: number;
  readonly protocol: "tcp";
  readonly service: string;
}

export async function probeConfirmedNetworkScope(input: {
  readonly confirmedScope: readonly NetworkScopeEntry[];
  readonly requestedAddresses?: readonly string[];
  readonly ports?: readonly ProbePortSpec[];
  readonly timeoutMs?: number;
  readonly tcpProbe?: TcpProbeFn;
  readonly resolveHost?: ResolveHostFn;
}): Promise<{
  readonly scannedAddresses: readonly string[];
  readonly portsChecked: readonly number[];
  readonly openObservations: readonly ProbedExposureObservation[];
}> {
  const confirmedSet = new Set(
    input.confirmedScope
      .filter((s) => Boolean(s.confirmedBy && s.confirmedAt))
      .map((s) => s.address.trim().toLowerCase()),
  );

  const targets =
    input.requestedAddresses && input.requestedAddresses.length > 0
      ? input.requestedAddresses.map((a) => a.trim().toLowerCase()).filter(Boolean)
      : [...confirmedSet];

  for (const addr of targets) {
    if (!confirmedSet.has(addr)) {
      throw new AppError(
        "network.address_not_in_confirmed_scope",
        `Refused to probe '${addr}': address is not in the operator-confirmed network scope`,
        403,
      );
    }
  }

  // Check every target before probing any of them.
  const resolveHost = input.resolveHost ?? defaultResolveHost;
  const connectTo = new Map<string, string>();
  for (const addr of targets) {
    connectTo.set(addr, await resolvePublicTarget(addr, resolveHost));
  }

  const ports = input.ports ?? DEFAULT_EXPOSURE_PORTS;
  const timeoutMs = input.timeoutMs ?? 1500;
  const probe = input.tcpProbe ?? defaultTcpProbe;
  const openObservations: ProbedExposureObservation[] = [];

  for (const address of targets) {
    const results = await Promise.all(
      ports.map(async (spec) => ({
        spec,
        open: await probe(connectTo.get(address) ?? address, spec.port, timeoutMs),
      })),
    );
    for (const r of results) {
      if (r.open) {
        openObservations.push({
          address,
          port: r.spec.port,
          protocol: "tcp",
          service: r.spec.service,
        });
      }
    }
  }

  return {
    scannedAddresses: targets,
    portsChecked: ports.map((p) => p.port),
    openObservations,
  };
}
