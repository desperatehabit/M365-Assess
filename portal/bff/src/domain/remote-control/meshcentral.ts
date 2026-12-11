// MeshCentral login-token broker, embed URL builder, RustDesk fallback link builder,
// and Intune/RMM MeshAgent deployment script generator (ADR-0021 + 2026-12-11 defaults).
//
// Security guarantees:
// - Operators never hold standing MeshCentral credentials; every session mints a
//   short-lived AES-256-GCM login token using the portal's OS-stored loginTokenKey.
// - URLs are validated strictly as HTTPS (no javascript:, http:, or embedded credentials).
// - RustDesk fallback is strictly a loose deep link (`rustdesk://connection/new/<id>`),
//   keeping AGPL-3.0 code completely separate from the portal.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type {
  MeshAgentDeployScriptView,
  RemoteControlCapability,
  RemoteControlDeploymentMethod,
  RemoteControlMode,
} from "@m365-assess/contracts/remote-control";

const MESHCENTRAL_VIEWMODES: Readonly<Record<RemoteControlCapability, number>> = Object.freeze({
  desktop: 11,
  terminal: 12,
  files: 13,
});

const RUSTDESK_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const SAFE_NODE_ID_RE = /^[A-Za-z0-9/_:@.-]{4,160}$/;

/** Normalizes a MeshCentral loginTokenKey (64-hex or arbitrary passphrase -> 32-byte AES-256 key). */
function deriveAes256Key(keyMaterial: string): Buffer {
  const trimmed = keyMaterial.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }
  return createHash("sha256").update(trimmed, "utf8").digest();
}

export function normalizeHttpsUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error("URL must be a valid https:// address");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Remote control server URL must use https://");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Remote control server URL must not contain embedded credentials");
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

export function validateMeshNodeId(nodeId: string): string {
  const trimmed = nodeId.trim();
  if (!SAFE_NODE_ID_RE.test(trimmed)) {
    throw new Error("Invalid MeshCentral node ID format");
  }
  return trimmed;
}

export function validateRustDeskId(rustdeskId: string): string {
  const trimmed = rustdeskId.trim();
  if (!RUSTDESK_ID_RE.test(trimmed)) {
    throw new Error("Invalid RustDesk ID format (expected 4-64 alphanumeric characters)");
  }
  return trimmed;
}

/**
 * Mints a short-lived MeshCentral login token using MeshCentral's AES-256-GCM
 * loginTokenKey wire format (`base64url(iv[12] || authTag[16] || ciphertext)`),
 * encoding `{ a: 3, u: "user/<domain>/<user>", time: epochSeconds }`.
 */
export function createMeshCentralLoginToken(input: {
  readonly keyMaterial: string;
  readonly meshUser: string;
  readonly meshDomain?: string;
  readonly nowEpochSeconds?: number;
}): string {
  const key = deriveAes256Key(input.keyMaterial);
  const iv = randomBytes(12);
  const domain = (input.meshDomain ?? "").trim();
  const user = input.meshUser.trim() || "portal-broker";
  const payload = JSON.stringify({
    a: 3,
    u: `user/${domain}/${user}`,
    time: input.nowEpochSeconds ?? Math.floor(Date.now() / 1000),
  });
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

/** Decodes and verifies a token minted by `createMeshCentralLoginToken` (used for tests and self-checks). */
export function verifyMeshCentralLoginToken(
  token: string,
  keyMaterial: string,
): { a: number; u: string; time: number } {
  const buf = Buffer.from(token, "base64url");
  if (buf.length < 29) throw new Error("Token too short");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ciphertext = buf.subarray(28);
  const key = deriveAes256Key(keyMaterial);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  return JSON.parse(plaintext) as { a: number; u: string; time: number };
}

/**
 * Builds the chrome-free embedded MeshCentral session URL scoped to a single node
 * and capability, requiring user consent when `mode === "attended"`.
 */
export function buildMeshCentralEmbedUrl(input: {
  readonly meshcentralUrl: string;
  readonly token: string;
  readonly meshNodeId: string;
  readonly capability: RemoteControlCapability;
  readonly mode: RemoteControlMode;
}): string {
  const base = normalizeHttpsUrl(input.meshcentralUrl);
  const nodeId = validateMeshNodeId(input.meshNodeId);
  const params = new URLSearchParams();
  params.set("login", input.token);
  params.set("gotonode", nodeId);
  params.set("viewmode", String(MESHCENTRAL_VIEWMODES[input.capability]));
  // hide=31 hides MeshCentral's top header, tabs, and navigation so the portal owns chrome & auth.
  params.set("hide", "31");
  if (input.mode === "attended") {
    params.set("consent", "1");
  }
  return `${base}/?${params.toString()}`;
}

/** Builds a loosely integrated RustDesk fallback deep link (`rustdesk://connection/new/<id>`). */
export function buildRustDeskFallbackUrl(rustdeskId: string): string {
  const safeId = validateRustDeskId(rustdeskId);
  return `rustdesk://connection/new/${encodeURIComponent(safeId)}`;
}

function psSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function shSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * Generates tenant-scoped MeshAgent deployment scripts for Intune Win32 / PowerShell
 * or RMM rollout (per 2026-12-11 decision: deploy MeshAgent via Intune/RMM; keep
 * the read-only posture agent separate).
 */
export function buildMeshAgentDeployScripts(input: {
  readonly tenantId: string;
  readonly deploymentMethod: RemoteControlDeploymentMethod;
  readonly meshcentralUrl: string | null;
  readonly meshGroupId: string | null;
}): MeshAgentDeployScriptView {
  const baseUrl = input.meshcentralUrl ? normalizeHttpsUrl(input.meshcentralUrl) : "https://mesh.example.invalid";
  const groupId = (input.meshGroupId ?? "REPLACE_WITH_MESH_GROUP_ID").trim();
  const winUrl = `${baseUrl}/meshagents?id=4&meshid=${encodeURIComponent(groupId)}`;
  const linuxUrl = `${baseUrl}/meshagents?script=1&id=6&meshid=${encodeURIComponent(groupId)}`;

  const windowsPowerShellScript = [
    "# M365-Assess Portal — Tenant-scoped MeshAgent Installer (Intune / RMM)",
    `# Tenant: ${input.tenantId} | Method: ${input.deploymentMethod}`,
    "$ErrorActionPreference = 'Stop'",
    `$InstallerUrl = ${psSingleQuote(winUrl)}`,
    "$TempExe = Join-Path $env:TEMP 'MeshAgent64.exe'",
    "Invoke-WebRequest -Uri $InstallerUrl -OutFile $TempExe -UseBasicParsing",
    "Start-Process -FilePath $TempExe -ArgumentList '-fullinstall' -Wait -NoNewWindow",
    "Remove-Item -Path $TempExe -Force -ErrorAction SilentlyContinue",
  ].join("\n");

  const intuneDetectionScript = [
    "# Intune Win32 Detection Script for MeshAgent",
    "$svc = Get-Service -Name 'Mesh Agent' -ErrorAction SilentlyContinue",
    "if ($svc -and $svc.Status -eq 'Running') {",
    "  Write-Output 'MeshAgent installed and running'",
    "  exit 0",
    "}",
    "exit 1",
  ].join("\n");

  const linuxShellScript = [
    "#!/usr/bin/env bash",
    `# M365-Assess Portal — Tenant-scoped MeshAgent Installer (${input.tenantId})`,
    "set -euo pipefail",
    `INSTALL_URL=${shSingleQuote(linuxUrl)}`,
    "TMP_SCRIPT=$(mktemp)",
    "trap 'rm -f \"$TMP_SCRIPT\"' EXIT",
    "curl -fsSL \"$INSTALL_URL\" -o \"$TMP_SCRIPT\"",
    "chmod +x \"$TMP_SCRIPT\"",
    "sudo bash \"$TMP_SCRIPT\"",
  ].join("\n");

  return {
    tenantId: input.tenantId,
    deploymentMethod: input.deploymentMethod,
    meshcentralUrl: input.meshcentralUrl,
    meshGroupId: input.meshGroupId,
    windowsPowerShellScript,
    linuxShellScript,
    intuneDetectionScript,
  };
}
