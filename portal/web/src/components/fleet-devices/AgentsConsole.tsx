"use client";

import React, { useCallback, useEffect, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import type {
  AgentEnrolmentTokenRecord,
  AgentRecord,
  AgentReleaseChannelRecord,
  AgentReleaseHistoryEvent,
  AgentRole,
  CreatedAgentEnrolmentToken,
} from "@m365-assess/contracts/fleet-devices";
import {
  createTenantAgentToken,
  fetchAgentReleases,
  fetchTenantAgents,
  fetchTenantAgentTokens,
  promotePilotReleaseToAll,
  publishAgentRelease,
  revokeTenantAgent,
  setTenantAgentRole,
} from "../../lib/fleetDevicesApi";
import type { Fetcher } from "../../lib/remediationApi";

export interface AgentsConsoleProps {
  readonly tenantId: string;
  readonly fetcher?: Fetcher;
}

const pageStyle: CSSProperties = {
  padding: "24px",
  maxWidth: "1360px",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  gap: "18px",
  color: "var(--text)",
};

const cardStyle: CSSProperties = {
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  padding: "16px 18px",
  boxShadow: "var(--shadow-card)",
};

const inputStyle: CSSProperties = {
  width: "100%",
  padding: "7px 10px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--bg)",
  color: "var(--text)",
  fontSize: "13px",
};

function stateBadge(state: AgentRecord["state"]): CSSProperties {
  const base: CSSProperties = {
    display: "inline-flex",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "11px",
    fontWeight: 600,
  };
  if (state === "active") {
    return { ...base, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" };
  }
  if (state === "revoked") {
    return { ...base, background: "var(--danger-soft, rgba(220, 38, 38, 0.14))", color: "var(--danger-text, #b91c1c)", border: "1px solid var(--danger, #dc2626)" };
  }
  return { ...base, background: "var(--warn-soft, rgba(217, 119, 6, 0.14))", color: "var(--warn-text, #b45309)", border: "1px solid var(--warn, #d97706)" };
}

export function AgentsConsole({ tenantId, fetcher }: AgentsConsoleProps): ReactElement {
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [tokens, setTokens] = useState<AgentEnrolmentTokenRecord[]>([]);
  const [releases, setReleases] = useState<AgentReleaseChannelRecord[]>([]);
  const [releaseHistory, setReleaseHistory] = useState<AgentReleaseHistoryEvent[]>([]);
  const [createdToken, setCreatedToken] = useState<CreatedAgentEnrolmentToken | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [label, setLabel] = useState("Windows & Linux Pilot");
  const [maxUses, setMaxUses] = useState(25);
  const [expiresInHours, setExpiresInHours] = useState(72);

  // Release publication form (always starts in pilot before promotion -> all)
  const [relVersion, setRelVersion] = useState("0.1.0");
  const [relWinUrl, setRelWinUrl] = useState("");
  const [relWinSha, setRelWinSha] = useState("");
  const [relWinSig, setRelWinSig] = useState("");
  const [relNotes, setRelNotes] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [agentList, tokenList, releaseData] = await Promise.all([
        fetchTenantAgents(tenantId, fetcher),
        fetchTenantAgentTokens(tenantId, fetcher),
        fetchAgentReleases(fetcher).catch(() => ({ channels: [], history: [] })),
      ]);
      setAgents(agentList);
      setTokens(tokenList);
      setReleases(releaseData.channels);
      setReleaseHistory(releaseData.history);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, fetcher]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCreateToken(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!label.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createTenantAgentToken(
        tenantId,
        { label: label.trim(), maxUses, expiresInHours },
        fetcher,
      );
      setCreatedToken(created);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleRole(agent: AgentRecord): Promise<void> {
    const nextRole: AgentRole = agent.role === "endpoint" ? "collector" : "endpoint";
    setBusy(true);
    setError(null);
    try {
      await setTenantAgentRole(tenantId, agent.id, nextRole, fetcher);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(agentId: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await revokeTenantAgent(tenantId, agentId, fetcher);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishPilotRelease(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await publishAgentRelease(
        {
          channel: "pilot",
          version: relVersion.trim(),
          releaseNotes: relNotes.trim(),
          artifacts: {
            windows: { url: relWinUrl.trim(), sha256: relWinSha.trim(), signature: relWinSig.trim() },
          },
        },
        fetcher,
      );
      setRelWinUrl("");
      setRelWinSha("");
      setRelWinSig("");
      setRelNotes("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handlePromotePilot(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await promotePilotReleaseToAll(undefined, fetcher);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={pageStyle}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "24px", fontWeight: 700 }}>First-Party Portal Agents</h1>
          <p style={{ margin: "6px 0 0", color: "var(--text-soft)", fontSize: "14px" }}>
            Read-only Windows &amp; Linux posture collectors checking in over outbound HTTPS (`POST /v1/agent/enrol`, `POST /v1/agent/checkin`). No remote shell or arbitrary command channel.
          </p>
        </div>
        <Link
          href={`/devices/all?tenantId=${encodeURIComponent(tenantId)}`}
          style={{
            padding: "8px 12px",
            borderRadius: "8px",
            border: "1px solid var(--border)",
            background: "var(--bg-elev)",
            color: "var(--text)",
            fontSize: "13px",
            textDecoration: "none",
            fontWeight: 600,
          }}
        >
          ← All Devices
        </Link>
      </div>

      {error && (
        <div style={{ ...cardStyle, borderColor: "var(--danger, #dc2626)", color: "var(--danger-text, #b91c1c)" }}>
          {error}
        </div>
      )}

      {/* Enrolment Token Generator */}
      <form onSubmit={(e) => void handleCreateToken(e)} style={cardStyle}>
        <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>Generate Enrolment Token</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px" }}>
          <label style={{ fontSize: "12px" }}>
            Label *
            <input style={inputStyle} value={label} onChange={(e) => setLabel(e.target.value)} required />
          </label>
          <label style={{ fontSize: "12px" }}>
            Max Uses
            <input style={inputStyle} type="number" min={1} max={1000} value={maxUses} onChange={(e) => setMaxUses(Number(e.target.value))} />
          </label>
          <label style={{ fontSize: "12px" }}>
            Expires In (hours)
            <input style={inputStyle} type="number" min={1} max={2160} value={expiresInHours} onChange={(e) => setExpiresInHours(Number(e.target.value))} />
          </label>
        </div>
        <div style={{ marginTop: "10px", display: "flex", justifyContent: "flex-end" }}>
          <button type="submit" disabled={busy} style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: "var(--accent)", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
            Generate Token
          </button>
        </div>

        {createdToken && (
          <div style={{ marginTop: "14px", padding: "12px", borderRadius: "8px", background: "var(--bg)", border: "1px solid var(--success)" }}>
            <div style={{ fontWeight: 600, fontSize: "13px", color: "var(--success-text)" }}>
              Enrolment Token Created (shown once — only its SHA-256 hash is stored):
            </div>
            <pre style={{ margin: "8px 0 0", padding: "8px", borderRadius: "6px", background: "var(--bg-elev)", fontSize: "12px", overflowX: "auto" }}>
              {createdToken.plaintextToken}
            </pre>
            <div style={{ fontSize: "12px", color: "var(--text-soft)", marginTop: "8px" }}>
              Use with <code>POST /v1/agent/enrol</code> (expires {createdToken.token.expiresAt.slice(0, 16)}Z, max {createdToken.token.maxUses} uses).
            </div>
          </div>
        )}
      </form>

      {/* Enrolled Agents Table */}
      <div style={cardStyle}>
        <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>Enrolled Agents ({agents.length})</h2>
        {loading ? (
          <p style={{ color: "var(--text-soft)", margin: 0 }}>Loading agents...</p>
        ) : agents.length === 0 ? (
          <p style={{ color: "var(--text-soft)", margin: 0 }}>No portal agents enrolled for this tenant yet.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                  <th style={{ padding: "8px" }}>Hostname</th>
                  <th style={{ padding: "8px" }}>Platform / OS</th>
                  <th style={{ padding: "8px" }}>Role</th>
                  <th style={{ padding: "8px" }}>Version</th>
                  <th style={{ padding: "8px" }}>State</th>
                  <th style={{ padding: "8px" }}>Last Check-In</th>
                  <th style={{ padding: "8px" }}>Last Result</th>
                  <th style={{ padding: "8px" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {agents.map((a) => (
                  <tr key={a.id} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{a.hostname}</td>
                    <td style={{ padding: "8px" }}>{a.platform} {a.osName ? `(${a.osName})` : ""}</td>
                    <td style={{ padding: "8px" }}>{a.role}</td>
                    <td style={{ padding: "8px" }}>{a.version}</td>
                    <td style={{ padding: "8px" }}><span style={stateBadge(a.state)}>{a.state}</span></td>
                    <td style={{ padding: "8px", color: "var(--text-soft)" }}>{a.lastCheckInAt ? a.lastCheckInAt.slice(0, 16) : "—"}</td>
                    <td style={{ padding: "8px", color: "var(--text-soft)" }}>
                      {a.lastResultStatus ? `${a.lastResultStatus} (${a.lastResultCount})` : "—"}
                    </td>
                    <td style={{ padding: "8px", display: "flex", gap: "6px" }}>
                      {a.state !== "revoked" && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleToggleRole(a)}
                            style={{ padding: "4px 8px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: "12px", cursor: "pointer" }}
                          >
                            Set {a.role === "endpoint" ? "collector" : "endpoint"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRevoke(a.id)}
                            style={{ padding: "4px 8px", borderRadius: "6px", border: "1px solid var(--danger, #dc2626)", background: "transparent", color: "var(--danger-text, #b91c1c)", fontSize: "12px", cursor: "pointer" }}
                          >
                            Revoke
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Signed Release Channels (pilot -> all) */}
      <div style={cardStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "10px" }}>
          <div>
            <h2 style={{ margin: 0, fontSize: "16px" }}>Signed Agent Release Channels (pilot &rarr; all)</h2>
            <p style={{ margin: "4px 0 0", fontSize: "12px", color: "var(--text-soft)" }}>
              Publish SHA-256 + signed releases to <strong>pilot</strong> first, validate check-ins, then promote to <strong>all</strong>.
            </p>
          </div>
          {releases.some((r) => r.channel === "pilot") && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePromotePilot()}
              style={{ padding: "7px 12px", borderRadius: "8px", border: "none", background: "var(--accent)", color: "#fff", fontWeight: 600, fontSize: "13px", cursor: "pointer" }}
            >
              Promote pilot &rarr; all
            </button>
          )}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "12px", marginBottom: "14px" }}>
          {(["pilot", "all"] as const).map((ch) => {
            const rec = releases.find((r) => r.channel === ch);
            return (
              <div key={ch} style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)", background: "var(--bg)" }}>
                <div style={{ fontSize: "12px", fontWeight: 700, textTransform: "uppercase", color: "var(--text-soft)" }}>
                  Channel: {ch}
                </div>
                {rec ? (
                  <div style={{ marginTop: "6px", fontSize: "13px" }}>
                    <div style={{ fontWeight: 700 }}>v{rec.version}</div>
                    <div style={{ fontSize: "12px", color: "var(--text-soft)", marginTop: "2px" }}>
                      Published {rec.publishedAt.slice(0, 16)}Z by {rec.publishedBy}
                      {rec.promotedFrom ? ` (promoted from ${rec.promotedFrom})` : ""}
                    </div>
                    {rec.artifacts.windows && (
                      <div style={{ fontSize: "11px", fontFamily: "monospace", marginTop: "4px" }}>
                        win sha256: {rec.artifacts.windows.sha256.slice(0, 16)}&hellip;
                      </div>
                    )}
                    {rec.artifacts.linux && (
                      <div style={{ fontSize: "11px", fontFamily: "monospace", marginTop: "2px" }}>
                        linux sha256: {rec.artifacts.linux.sha256.slice(0, 16)}&hellip;
                      </div>
                    )}
                  </div>
                ) : (
                  <div style={{ marginTop: "6px", fontSize: "13px", color: "var(--text-soft)" }}>No signed release published.</div>
                )}
              </div>
            );
          })}
        </div>

        <form onSubmit={(e) => void handlePublishPilotRelease(e)}>
          <div style={{ fontSize: "13px", fontWeight: 600, marginBottom: "8px" }}>Publish Signed Release to Pilot Channel</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "8px" }}>
            <input aria-label="Release version" style={inputStyle} value={relVersion} onChange={(e) => setRelVersion(e.target.value)} placeholder="Version (e.g. 0.2.0)" required />
            <input aria-label="Signed Windows URL" style={inputStyle} value={relWinUrl} onChange={(e) => setRelWinUrl(e.target.value)} placeholder="https://.../agent-win.exe" required />
            <input aria-label="Windows SHA-256" style={inputStyle} value={relWinSha} onChange={(e) => setRelWinSha(e.target.value)} placeholder="64-char hex SHA-256" required />
            <input aria-label="Windows Signature" style={inputStyle} value={relWinSig} onChange={(e) => setRelWinSig(e.target.value)} placeholder="Detached signature" required />
            <input aria-label="Release notes" style={inputStyle} value={relNotes} onChange={(e) => setRelNotes(e.target.value)} placeholder="Release notes" />
          </div>
          <div style={{ marginTop: "8px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: "11px", color: "var(--text-soft)" }}>
              {releaseHistory.length > 0 ? `Recent history: ${releaseHistory.length} release event(s)` : "Unsigned artifacts are rejected by the BFF."}
            </span>
            <button type="submit" disabled={busy || !relWinUrl.trim() || !relWinSha.trim() || !relWinSig.trim()} style={{ padding: "6px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontWeight: 600, fontSize: "12px", cursor: "pointer" }}>
              Publish to Pilot
            </button>
          </div>
        </form>
      </div>

      {/* Token History */}
      <div style={cardStyle}>
        <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>Enrolment Tokens ({tokens.length})</h2>
        {tokens.length === 0 ? (
          <p style={{ color: "var(--text-soft)", margin: 0 }}>No enrolment tokens issued yet.</p>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                <th style={{ padding: "8px" }}>Label</th>
                <th style={{ padding: "8px" }}>Uses</th>
                <th style={{ padding: "8px" }}>Expires</th>
                <th style={{ padding: "8px" }}>Created By</th>
              </tr>
            </thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.id} style={{ borderBottom: "1px solid var(--border)" }}>
                  <td style={{ padding: "8px", fontWeight: 600 }}>{t.label}</td>
                  <td style={{ padding: "8px" }}>{t.uses} / {t.maxUses}</td>
                  <td style={{ padding: "8px", color: "var(--text-soft)" }}>{t.expiresAt.slice(0, 16)}Z</td>
                  <td style={{ padding: "8px", color: "var(--text-soft)" }}>{t.createdBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
