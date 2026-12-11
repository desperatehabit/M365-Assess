"use client";

import React, { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import {
  POLICY_STATE_LABELS,
  type PoliciesLibraryView,
  type PolicyDocumentDetailView,
  type PolicyState,
  type PolicyTemplateMeta,
} from "@m365-assess/contracts/policies";
import {
  createTenantPolicy,
  fetchPolicyDetail,
  fetchPolicyTemplates,
  fetchTenantPolicies,
  generatePolicyStarterSet,
  policyExportUrl,
  publishTenantPolicy,
  updateTenantPolicy,
} from "../../lib/policiesPoamApi";
import type { Fetcher } from "../../lib/remediationApi";

export interface PoliciesConsoleProps {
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

function stateBadge(state: PolicyState): CSSProperties {
  const base: CSSProperties = {
    display: "inline-flex",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "11px",
    fontWeight: 600,
    whiteSpace: "nowrap",
  };
  if (state === "published") {
    return { ...base, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" };
  }
  if (state === "in-review" || state === "approved") {
    return { ...base, background: "var(--warn-soft, rgba(217, 119, 6, 0.14))", color: "var(--warn-text, #b45309)", border: "1px solid var(--warn, #d97706)" };
  }
  return { ...base, background: "var(--surface, var(--bg))", color: "var(--text-soft)", border: "1px solid var(--border)" };
}

export function PoliciesConsole({ tenantId, fetcher }: PoliciesConsoleProps): ReactElement {
  const [library, setLibrary] = useState<PoliciesLibraryView | null>(null);
  const [templates, setTemplates] = useState<PolicyTemplateMeta[]>([]);
  const [selectedDoc, setSelectedDoc] = useState<PolicyDocumentDetailView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState<"all" | "published" | "draft" | "overdue">("all");

  // Generator / create state
  const [showCreate, setShowCreate] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [securityOfficer, setSecurityOfficer] = useState("");

  // Editor state for selectedDoc
  const [editTitle, setEditTitle] = useState("");
  const [editOwner, setEditOwner] = useState("");
  const [editReviewDate, setEditReviewDate] = useState("");
  const [editState, setEditState] = useState<PolicyState>("draft");
  const [editBody, setEditBody] = useState("");

  // Publish form (operator-recorded client approval)
  const [approver, setApprover] = useState("");
  const [approvedDate, setApprovedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [approvalNotes, setApprovalNotes] = useState("");
  const [approvalEvidenceArtifactId, setApprovalEvidenceArtifactId] = useState("");
  const [approvalFile, setApprovalFile] = useState<{
    filename: string;
    mediaType: string;
    contentBase64: string;
  } | null>(null);

  const loadAll = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      const [lib, tpls] = await Promise.all([
        fetchTenantPolicies(tenantId, fetcher),
        fetchPolicyTemplates(fetcher),
      ]);
      setLibrary(lib);
      setTemplates(tpls);
      if (!selectedTemplateId && tpls.length > 0) setSelectedTemplateId(tpls[0]!.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, fetcher, selectedTemplateId]);

  useEffect(() => {
    setLoading(true);
    void loadAll();
  }, [loadAll]);

  const openDocument = async (docId: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const detail = await fetchPolicyDetail(tenantId, docId, fetcher);
      setSelectedDoc(detail);
      setEditTitle(detail.title);
      setEditOwner(detail.owner ?? "");
      setEditReviewDate(detail.nextReviewDate ?? "");
      setEditState(detail.state === "published" ? "in-review" : detail.state);
      setEditBody(detail.body);
      setApprover(detail.approvedBy ?? "");
      setApprovalNotes(detail.approvalNotes ?? "");
      setApprovalEvidenceArtifactId(detail.approvalEvidenceArtifactId ?? "");
      setApprovalFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateSet = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await generatePolicyStarterSet(
        tenantId,
        { securityOfficer: securityOfficer.trim() || null },
        fetcher,
      );
      setNotice(`Generated ${res.createdCount} policy draft(s) from templates (${res.skippedCount} already existed).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateFromTemplate = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!selectedTemplateId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createTenantPolicy(
        tenantId,
        { templateId: selectedTemplateId, securityOfficer: securityOfficer.trim() || null },
        fetcher,
      );
      setNotice(`Created draft policy '${created.title}'.`);
      setShowCreate(false);
      await loadAll();
      await openDocument(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDraft = async (): Promise<void> => {
    if (!selectedDoc) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await updateTenantPolicy(
        tenantId,
        selectedDoc.id,
        {
          title: editTitle.trim(),
          owner: editOwner.trim() || null,
          nextReviewDate: editReviewDate.trim() || null,
          state: editState === "published" ? "in-review" : editState,
          body: editBody,
        },
        fetcher,
      );
      setNotice(`Saved draft changes for '${editTitle.trim()}'.`);
      await loadAll();
      await openDocument(selectedDoc.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePublish = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!selectedDoc) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      // Save any pending body edits before freezing the published version.
      await updateTenantPolicy(
        tenantId,
        selectedDoc.id,
        {
          title: editTitle.trim(),
          owner: editOwner.trim() || null,
          body: editBody,
        },
        fetcher,
      );
      const res = await publishTenantPolicy(
        tenantId,
        selectedDoc.id,
        {
          approvedBy: approver.trim(),
          approvedAt: approvedDate,
          nextReviewDate: editReviewDate.trim() || undefined,
          approvalNotes: approvalNotes.trim() || undefined,
          approvalEvidenceArtifactId: approvalEvidenceArtifactId.trim() || undefined,
          approvalEvidenceFile: approvalFile ?? undefined,
        },
        fetcher,
      );
      setApprovalFile(null);
      setNotice(
        `Published '${res.document.title}' v${res.version.versionNumber} (SHA-256: ${res.version.sha256.slice(0, 12)}…). Mapped documentation controls are now credited.`,
      );
      await loadAll();
      await openDocument(selectedDoc.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const filteredDocs = useMemo(() => {
    if (!library) return [];
    const q = search.trim().toLowerCase();
    return library.documents.filter((d) => {
      if (stateFilter === "published" && d.state !== "published") return false;
      if (stateFilter === "draft" && d.state !== "draft" && d.state !== "in-review") return false;
      if (stateFilter === "overdue" && !d.isReviewOverdue) return false;
      if (q && !`${d.title} ${d.category} ${d.owner ?? ""}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [library, search, stateFilter]);

  if (loading && !library) {
    return (
      <div style={pageStyle} data-testid="policies-loading">
        <p style={{ color: "var(--text-soft)" }}>Loading security policies...</p>
      </div>
    );
  }

  return (
    <div style={pageStyle} data-testid="policies-console">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "24px", fontWeight: 700 }}>Policy Documentation</h1>
          <p style={{ margin: "4px 0 0", fontSize: "13.5px", color: "var(--text-soft)" }}>
            Written security policies for <strong style={{ color: "var(--text)" }}>{library?.tenantName ?? tenantId}</strong>.
            Publishing a policy freezes a SHA-256 version in the Evidence Locker and satisfies its mapped documentation controls.
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGenerateSet()}
            data-testid="policies-generate-set-btn"
            style={{
              padding: "8px 14px",
              borderRadius: "6px",
              border: "none",
              background: "var(--accent)",
              color: "var(--on-accent)",
              fontSize: "13px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Generate starter set ({templates.length})
          </button>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            data-testid="policies-new-toggle"
            style={{
              padding: "8px 13px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg-elev)",
              color: "var(--text)",
              fontSize: "13px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            New from template
          </button>
          <Link
            href={`/poam?tenantId=${encodeURIComponent(tenantId)}`}
            style={{
              padding: "8px 13px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg-elev)",
              color: "var(--text)",
              fontSize: "13px",
              fontWeight: 600,
              textDecoration: "none",
            }}
          >
            POA&amp;M Register →
          </Link>
        </div>
      </div>

      {error && (
        <div role="alert" style={{ padding: "10px 14px", borderRadius: "8px", background: "var(--danger-soft)", border: "1px solid var(--danger)", color: "var(--danger-text)", fontSize: "13px" }}>
          {error}
        </div>
      )}
      {notice && (
        <div role="status" data-testid="policies-notice" style={{ padding: "10px 14px", borderRadius: "8px", background: "var(--success-soft)", border: "1px solid var(--success)", color: "var(--success-text)", fontSize: "13px" }}>
          {notice}
        </div>
      )}

      {library && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "10px" }}>
          {[
            { label: "Total Policies", value: String(library.summary.total), sub: "In tenant library" },
            { label: "Published", value: String(library.summary.published), sub: "Satisfying controls" },
            { label: "Draft / Review", value: String(library.summary.draft + library.summary.inReview), sub: "Pending approval" },
            { label: "Review Overdue", value: String(library.summary.reviewOverdue), sub: `${library.summary.reviewDueSoon} due within 30d` },
            { label: "Controls Covered", value: String(library.summary.controlsCovered), sub: "Across frameworks" },
          ].map((kpi) => (
            <div key={kpi.label} style={{ ...cardStyle, padding: "12px 14px" }}>
              <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-soft)", fontWeight: 600 }}>{kpi.label}</div>
              <div style={{ fontSize: "22px", fontWeight: 700, marginTop: "2px" }}>{kpi.value}</div>
              <div style={{ fontSize: "11.5px", color: "var(--text-soft)" }}>{kpi.sub}</div>
            </div>
          ))}
        </div>
      )}

      {showCreate && (
        <form onSubmit={handleCreateFromTemplate} style={{ ...cardStyle, borderColor: "var(--accent)", display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }}>
          <div style={{ flex: "1 1 280px" }}>
            <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Policy Template</label>
            <select aria-label="Policy template" style={inputStyle} value={selectedTemplateId} onChange={(e) => setSelectedTemplateId(e.target.value)}>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} ({t.category})
                </option>
              ))}
            </select>
          </div>
          <div style={{ flex: "1 1 200px" }}>
            <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Security Officer / Owner (optional)</label>
            <input type="text" style={inputStyle} placeholder="e.g. Jane Smith, CISO" value={securityOfficer} onChange={(e) => setSecurityOfficer(e.target.value)} />
          </div>
          <button type="submit" disabled={busy} style={{ padding: "8px 14px", borderRadius: "6px", border: "none", background: "var(--accent)", color: "var(--on-accent)", fontWeight: 600, cursor: "pointer" }}>
            Create Draft
          </button>
        </form>
      )}

      {/* Filter Bar */}
      <div style={{ ...cardStyle, display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
        <input
          type="search"
          placeholder="Search policies..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ ...inputStyle, width: "auto", minWidth: "220px" }}
        />
        {(
          [
            ["all", "All"],
            ["published", "Published"],
            ["draft", "Draft / In review"],
            ["overdue", "Review overdue"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setStateFilter(key)}
            style={{
              padding: "5px 11px",
              borderRadius: "999px",
              border: `1px solid ${stateFilter === key ? "var(--accent)" : "var(--border)"}`,
              background: stateFilter === key ? "var(--accent-soft, rgba(37, 99, 235, 0.14))" : "var(--bg)",
              color: stateFilter === key ? "var(--accent-text, var(--accent))" : "var(--text-soft)",
              fontSize: "12px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Policies Register */}
      <div style={{ ...cardStyle, padding: 0, overflowX: "auto" }}>
        {filteredDocs.length === 0 ? (
          <div style={{ padding: "28px", textAlign: "center", color: "var(--text-soft)" }}>
            No policies yet. Click <strong>Generate starter set</strong> to create all 20 MSP policy drafts pre-filled
            with this client&apos;s Environment Profile variables.
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", padding: "11px 14px", borderBottom: "1px solid var(--border)" }}>Policy</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Status</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Version</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Approved By</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Next Review</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Controls</th>
                <th style={{ textAlign: "right", padding: "11px 14px", borderBottom: "1px solid var(--border)" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredDocs.map((doc) => (
                <tr key={doc.id} data-testid={`policy-row-${doc.id}`}>
                  <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)" }}>
                    <div style={{ fontWeight: 600 }}>{doc.title}</div>
                    <div style={{ fontSize: "11.5px", color: "var(--text-soft)" }}>{doc.category}</div>
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)" }}>
                    <span style={stateBadge(doc.state)}>{POLICY_STATE_LABELS[doc.state]}</span>
                    {doc.isReviewOverdue && (
                      <div style={{ fontSize: "11px", color: "var(--danger-text, var(--danger))", fontWeight: 600, marginTop: "2px" }}>
                        Review overdue
                      </div>
                    )}
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)" }}>
                    {doc.currentVersion > 0 ? `v${doc.currentVersion}` : "Draft"}
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                    {doc.approvedBy ?? "—"}
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                    {doc.nextReviewDate ?? "—"}
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)" }}>{doc.controls.length}</td>
                  <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", textAlign: "right", whiteSpace: "nowrap" }}>
                    <button
                      type="button"
                      onClick={() => void openDocument(doc.id)}
                      data-testid={`policy-edit-${doc.id}`}
                      style={{
                        padding: "5px 10px",
                        borderRadius: "6px",
                        border: "1px solid var(--border)",
                        background: "var(--bg)",
                        color: "var(--text)",
                        fontSize: "12px",
                        fontWeight: 600,
                        cursor: "pointer",
                        marginRight: "8px",
                      }}
                    >
                      Edit / Publish
                    </button>
                    <a href={policyExportUrl(tenantId, doc.id, "docx")} style={{ color: "var(--accent-text, var(--accent))", fontSize: "12px", fontWeight: 600, textDecoration: "none" }}>
                      Word
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Selected Policy Editor & Publish Panel */}
      {selectedDoc && (
        <div style={{ ...cardStyle, borderColor: "var(--accent)", display: "grid", gridTemplateColumns: "2fr 1fr", gap: "18px" }} data-testid="policy-editor-panel">
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0, fontSize: "16px" }}>Edit Policy Draft</h3>
              <button type="button" onClick={() => setSelectedDoc(null)} style={{ background: "none", border: "none", color: "var(--text-soft)", cursor: "pointer" }}>
                Close ✕
              </button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "10px" }}>
              <div>
                <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Title</label>
                <input type="text" style={inputStyle} value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Owner</label>
                <input type="text" style={inputStyle} value={editOwner} onChange={(e) => setEditOwner(e.target.value)} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Next Review Date</label>
                <input type="date" style={inputStyle} value={editReviewDate} onChange={(e) => setEditReviewDate(e.target.value)} />
              </div>
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Policy Body (Markdown)</label>
              <textarea rows={14} style={{ ...inputStyle, fontFamily: "var(--font-mono)", fontSize: "12.5px" }} value={editBody} onChange={(e) => setEditBody(e.target.value)} />
            </div>
            <div style={{ display: "flex", gap: "8px", justifyContent: "space-between", flexWrap: "wrap" }}>
              <div style={{ display: "flex", gap: "8px" }}>
                <a href={policyExportUrl(tenantId, selectedDoc.id, "docx")} style={{ color: "var(--accent-text, var(--accent))", fontSize: "12.5px", fontWeight: 600 }}>Download .docx</a>
                <a href={policyExportUrl(tenantId, selectedDoc.id, "html")} style={{ color: "var(--accent-text, var(--accent))", fontSize: "12.5px", fontWeight: 600 }}>Download .html</a>
                <a href={policyExportUrl(tenantId, selectedDoc.id, "md")} style={{ color: "var(--accent-text, var(--accent))", fontSize: "12.5px", fontWeight: 600 }}>Download .md</a>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveDraft()}
                style={{ padding: "7px 14px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontWeight: 600, cursor: "pointer" }}
              >
                Save Draft
              </button>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <form onSubmit={handlePublish} style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)", background: "var(--bg)", display: "flex", flexDirection: "column", gap: "10px" }}>
              <h4 style={{ margin: 0, fontSize: "14px" }}>Record Client Approval &amp; Publish</h4>
              <p style={{ margin: 0, fontSize: "12px", color: "var(--text-soft)" }}>
                Operator-recorded approval: log client sign-off, attach signed PDF/email to Evidence Locker, and freeze an immutable SHA-256 version.
              </p>
              <div>
                <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Client Approver (required)</label>
                <input
                  type="text"
                  required
                  aria-label="Client approver"
                  placeholder="e.g. Jane Smith, CEO"
                  style={inputStyle}
                  value={approver}
                  onChange={(e) => setApprover(e.target.value)}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Approval Date</label>
                <input type="date" style={inputStyle} value={approvedDate} onChange={(e) => setApprovedDate(e.target.value)} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Approval Reference / Note</label>
                <input
                  type="text"
                  aria-label="Approval notes"
                  placeholder="e.g. Signed PDF emailed by VP Operations"
                  style={inputStyle}
                  value={approvalNotes}
                  onChange={(e) => setApprovalNotes(e.target.value)}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>
                  Attach Signed Approval (PDF / Email)
                </label>
                <input
                  type="file"
                  aria-label="Signed approval evidence file"
                  accept=".pdf,.eml,.msg,.png,.jpg,.jpeg,.txt"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) {
                      setApprovalFile(null);
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => {
                      const dataUrl = typeof reader.result === "string" ? reader.result : "";
                      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] ?? "" : "";
                      if (base64) {
                        setApprovalFile({
                          filename: file.name,
                          mediaType: file.type || "application/octet-stream",
                          contentBase64: base64,
                        });
                      }
                    };
                    reader.readAsDataURL(file);
                  }}
                  style={{ fontSize: "12px", color: "var(--text-soft)" }}
                />
                {approvalFile && (
                  <div style={{ fontSize: "11px", color: "var(--accent-text, var(--accent))", marginTop: "3px" }}>
                    Ready to archive: {approvalFile.filename}
                  </div>
                )}
              </div>
              <button
                type="submit"
                disabled={busy}
                data-testid="policy-publish-btn"
                style={{ padding: "8px 14px", borderRadius: "6px", border: "none", background: "var(--accent)", color: "var(--on-accent)", fontWeight: 600, cursor: "pointer" }}
              >
                Publish v{selectedDoc.currentVersion + 1}
              </button>
            </form>

            <div style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)", background: "var(--bg)" }}>
              <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "6px" }}>
                Mapped Controls ({selectedDoc.controls.length})
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                {selectedDoc.controls.map((c) => (
                  <Link
                    key={`${c.frameworkId}:${c.controlId}`}
                    href={`/frameworks/${encodeURIComponent(c.frameworkId)}?tenantId=${encodeURIComponent(tenantId)}`}
                    style={{ padding: "2px 6px", borderRadius: "4px", border: "1px solid var(--border)", fontSize: "11px", color: "var(--text)", textDecoration: "none" }}
                  >
                    {c.frameworkId}:{c.controlId}
                  </Link>
                ))}
              </div>
            </div>

            {selectedDoc.versions.length > 0 && (
              <div style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)", background: "var(--bg)" }}>
                <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "6px" }}>Published Versions</div>
                <ul style={{ margin: 0, paddingLeft: "16px", fontSize: "12px", color: "var(--text-soft)" }}>
                  {selectedDoc.versions.map((v) => (
                    <li key={v.id} style={{ marginBottom: "6px" }}>
                      <strong>v{v.versionNumber}</strong> · {v.approvedBy} ({v.approvedAt}) ·{" "}
                      <code>{v.sha256.slice(0, 10)}…</code>
                      {v.approvedRecordedBy && (
                        <div style={{ fontSize: "11px" }}>Recorded by: {v.approvedRecordedBy}</div>
                      )}
                      {v.approvalNotes && (
                        <div style={{ fontSize: "11px" }}>Note: {v.approvalNotes}</div>
                      )}
                      {v.approvalEvidenceArtifactId && (
                        <div style={{ fontSize: "11px", color: "var(--accent-text, var(--accent))" }}>
                          Signed approval archived ({v.approvalEvidenceArtifactId.slice(0, 12)}…)
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
