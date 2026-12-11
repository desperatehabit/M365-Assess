#!/usr/bin/env bash
#
# RMM script template: silently installs the MeshCentral MeshAgent on a Linux
# server for ONE client's device group.
#
# Scope it per client: give each client organisation in the RMM tool its own
# values. Nothing is hardcoded here. Every value is an environment variable:
#
#   MESH_SERVER_URL     https:// URL of the MeshCentral server,
#                       e.g. https://mesh.example.com                 (required)
#   MESH_GROUP_ID       the client's 64-character device group ID: the value
#                       after "meshid=" in the group's agent link     (required)
#   MESH_AGENT_SHA256   SHA-256 of the agent binary for this machine's
#                       architecture, 64 hex characters               (required)
#   MESH_FORCE          set to 1 to reinstall an agent that is already active
#
# What it does:
#   1. Downloads the agent binary and the group's settings (.msh) over HTTPS
#      only (TLS 1.2 or newer, redirects refused). There is no http fallback.
#   2. Verifies the binary's SHA-256 before making it executable. A binary that
#      does not match is deleted and never run.
#   3. Checks that the settings file points at the same server.
#   4. Runs "./meshagent -fullinstall --copy-msh=1", the same command
#      MeshCentral's own install script uses.
#
# The agent binary is the same for every device group on one MeshCentral
# version, so one hash per architecture covers all clients. It changes when
# MeshCentral is upgraded. To get it, download
#   https://<server>/meshagents?id=6    (x86_64)   or   ?id=26   (aarch64)
# on a trusted machine and run sha256sum.
#
# Requirements: root, systemd, curl, sha256sum. x86_64 and aarch64 only.
# Exit code 0 = installed and active, 1 = failed.
#
# This installs the MeshCentral agent only. It is unrelated to the read-only
# M365-Assess posture agent.

set -euo pipefail

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
fail() { log "FAILED: $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "must run as root"

server_url="${MESH_SERVER_URL:-}"
group_id="${MESH_GROUP_ID:-}"
expected_sha256="${MESH_AGENT_SHA256:-}"
force="${MESH_FORCE:-0}"

[ -n "$server_url" ] || fail "MESH_SERVER_URL is not set"
[ -n "$group_id" ] || fail "MESH_GROUP_ID is not set"
[ -n "$expected_sha256" ] || fail "MESH_AGENT_SHA256 is not set; refusing to install an unverified binary"

server_url="${server_url%/}"
[[ "$server_url" =~ ^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$ ]] || fail "MESH_SERVER_URL must look like https://host or https://host:port"

group_id="${group_id#mesh//}"
[[ "$group_id" =~ ^[A-Za-z0-9@$]{64}$ ]] || fail "MESH_GROUP_ID must be the 64-character device group ID"

expected_sha256="$(printf '%s' "$expected_sha256" | tr 'A-F' 'a-f')"
[[ "$expected_sha256" =~ ^[0-9a-f]{64}$ ]] || fail "MESH_AGENT_SHA256 must be 64 hex characters"

for tool in curl sha256sum systemctl; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is required"
done
[ -d /run/systemd/system ] || fail "only systemd hosts are supported"

if [ "$force" != "1" ] && systemctl is-active --quiet meshagent 2>/dev/null; then
  log "meshagent service is already active; nothing to do"
  exit 0
fi

case "$(uname -m)" in
  x86_64 | amd64) agent_id=6 ;;
  aarch64 | arm64) agent_id=26 ;;
  *) fail "unsupported architecture: $(uname -m)" ;;
esac

server_host="${server_url#https://}"
server_host="${server_host%%:*}"

work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT
cd "$work_dir"

fetch() {
  # $1 = URL, $2 = output file. HTTPS only, TLS 1.2+, no redirects.
  curl --fail --silent --show-error --proto '=https' --tlsv1.2 --max-redirs 0 \
    --connect-timeout 30 --max-time 600 --output "$2" "$1"
}

log "downloading agent binary (id ${agent_id}) from ${server_host}"
fetch "${server_url}/meshagents?id=${agent_id}" meshagent || fail "could not download the agent binary"

actual_sha256="$(sha256sum meshagent | cut -d ' ' -f 1)"
if [ "$actual_sha256" != "$expected_sha256" ]; then
  rm -f meshagent
  fail "SHA-256 mismatch: expected ${expected_sha256}, got ${actual_sha256}; the binary was not run"
fi
log "agent binary verified"

# The group ID may contain @ and $, which must be percent-encoded in a query string.
encoded_group_id="${group_id//@/%40}"
encoded_group_id="${encoded_group_id//\$/%24}"
fetch "${server_url}/meshsettings?id=${encoded_group_id}" meshagent.msh || fail "could not download the device group settings"

mesh_server_line="$(grep -m 1 '^MeshServer=' meshagent.msh | tr -d '\r' || true)"
case "$mesh_server_line" in
  "MeshServer=wss://${server_host}:"* | "MeshServer=wss://${server_host}/"*) ;;
  *) fail "the settings file does not point at ${server_host}" ;;
esac

# MeshCentral's own install script records the init system in the settings file. 1 = systemd.
grep -v '^StartupType=' meshagent.msh > meshagent.msh.new
printf 'StartupType=1\n' >> meshagent.msh.new
mv meshagent.msh.new meshagent.msh

chmod 755 meshagent
log "installing"
./meshagent -fullinstall --copy-msh=1 || fail "the agent installer returned an error"

for _ in 1 2 3 4 5 6 7 8 9 10; do
  if systemctl is-active --quiet meshagent 2>/dev/null; then
    log "meshagent service is active"
    exit 0
  fi
  sleep 3
done
fail "meshagent service is not active after the install"
