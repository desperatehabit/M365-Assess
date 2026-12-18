// T-1003: the shared write-result reader.
import { describe, expect, it, vi } from "vitest";
import { ApiWriteError, isFailedWriteBody, readWriteResult, serverReason, writeJson } from "./apiWrite";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function caught(promise: Promise<unknown>): Promise<ApiWriteError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ApiWriteError);
    return err as ApiWriteError;
  }
  throw new Error("expected the write to throw");
}

describe("readWriteResult", () => {
  it("returns the parsed body of a successful write", async () => {
    await expect(readWriteResult(json({ id: "x", enabled: true }), "Save")).resolves.toEqual({ id: "x", enabled: true });
  });

  it("returns undefined for 204 No Content and an empty 200", async () => {
    await expect(readWriteResult(new Response(null, { status: 204 }), "Delete")).resolves.toBeUndefined();
    await expect(readWriteResult(new Response("", { status: 200 }), "Delete")).resolves.toBeUndefined();
  });

  it("throws the BFF message for a non-2xx response", async () => {
    const err = await caught(readWriteResult(json({ code: "tenant.conflict", message: "tenant is in use" }, 409), "Delete"));
    expect(err.message).toBe("tenant is in use");
    expect(err.status).toBe(409);
    expect(err.code).toBe("tenant.conflict");
  });

  it("falls back to the operation and status when the error body has no reason", async () => {
    const err = await caught(readWriteResult(new Response("", { status: 500 }), "Failed to delete"));
    expect(err.message).toBe("Failed to delete: HTTP 500");
  });

  it("uses a plain-text error body as the reason", async () => {
    const err = await caught(readWriteResult(new Response("upstream timeout", { status: 502 }), "Save"));
    expect(err.message).toBe("upstream timeout");
  });

  it("throws for HTTP 200 with result: failed, carrying the provider error", async () => {
    const err = await caught(
      readWriteResult(json({ action: "sync", result: "failed", error: "Graph returned 403" }), "Device action"),
    );
    expect(err.message).toBe("Graph returned 403");
    expect(err.status).toBe(200);
    expect((err.body as { result: string }).result).toBe("failed");
  });

  it("throws for HTTP 200 with status: failed, state: failed, ok: false or success: false", async () => {
    await caught(readWriteResult(json({ status: "failed", error: "patch failed" }), "Patch"));
    await caught(readWriteResult(json({ state: "failed" }), "Apply"));
    await caught(readWriteResult(json({ ok: false, message: "nope" }), "Apply"));
    const err = await caught(readWriteResult(json({ success: false, services: [] }), "Test connection"));
    expect(err.message).toBe("Test connection: the server reported the write failed");
  });

  it("does not treat pending or applied results as failures", async () => {
    await expect(readWriteResult(json({ state: "pending-approval", result: "pending" }), "Wipe")).resolves.toMatchObject({
      result: "pending",
    });
    await expect(readWriteResult(json({ result: "success", error: "" }), "Sync")).resolves.toMatchObject({ result: "success" });
  });
});

describe("helpers", () => {
  it("serverReason reads message, error, nested error.message, reason and detail", () => {
    expect(serverReason({ message: "m" })).toBe("m");
    expect(serverReason({ error: "e" })).toBe("e");
    expect(serverReason({ error: { message: "nested" } })).toBe("nested");
    expect(serverReason({ reason: "r" })).toBe("r");
    expect(serverReason({ detail: "d" })).toBe("d");
    expect(serverReason({ error: "" })).toBeNull();
    expect(serverReason(null)).toBeNull();
  });

  it("isFailedWriteBody ignores arrays and non-objects", () => {
    expect(isFailedWriteBody([{ result: "failed" }])).toBe(false);
    expect(isFailedWriteBody("failed")).toBe(false);
    expect(isFailedWriteBody({ result: "FAILED" })).toBe(true);
  });

  it("writeJson fetches then reads the result", async () => {
    const fetchFn = vi.fn(async () => json({ result: "failed", error: "boom" }));
    await expect(writeJson("/v1/x", { method: "POST" }, "X", fetchFn as unknown as typeof fetch)).rejects.toThrow("boom");
    expect(fetchFn).toHaveBeenCalledWith("/v1/x", { method: "POST" });
  });
});
