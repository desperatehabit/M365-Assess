// Scoped External Exposure Probe (EPIC-047 §4, §9, §10).
//
// Strictly refuses any address not present in the tenant's operator-confirmed
// network_scope table. Uses a bounded list of common management/perimeter ports
// and supports injecting a custom tcpProbe function for fast, offline unit tests.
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

  const ports = input.ports ?? DEFAULT_EXPOSURE_PORTS;
  const timeoutMs = input.timeoutMs ?? 1500;
  const probe = input.tcpProbe ?? defaultTcpProbe;
  const openObservations: ProbedExposureObservation[] = [];

  for (const address of targets) {
    const results = await Promise.all(
      ports.map(async (spec) => ({
        spec,
        open: await probe(address, spec.port, timeoutMs),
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
