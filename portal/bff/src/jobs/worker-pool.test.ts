import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { FeatureWorkerError } from "./feature-worker.js";
import { FeatureWorkerPool } from "./worker-pool.js";

const REPO_WORKERS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../workers",
);
const HOST_SOURCE = path.join(REPO_WORKERS_DIR, "worker-host.ps1");
const ERROR_TEXT_HELPER_SOURCE = path.join(
  REPO_WORKERS_DIR,
  "M365Portal.Workers",
  "Get-WorkerErrorText.ps1",
);

const cleanupDirs: string[] = [];
const activePools: FeatureWorkerPool[] = [];

async function makeTempWorkersDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "m365-pool-test-"));
  cleanupDirs.push(dir);
  await copyFile(HOST_SOURCE, path.join(dir, "worker-host.ps1"));
  await mkdir(path.join(dir, "M365Portal.Workers"), { recursive: true });
  await copyFile(
    ERROR_TEXT_HELPER_SOURCE,
    path.join(dir, "M365Portal.Workers", "Get-WorkerErrorText.ps1"),
  );

  // Echo worker: writes stray diagnostic text + JSON with current pwsh $PID.
  await writeFile(
    path.join(dir, "echo-pid.ps1"),
    [
      "param([Parameter(Mandatory)][string]$JobFile)",
      "$job = Get-Content -LiteralPath $JobFile -Raw | ConvertFrom-Json",
      "Write-Host 'banner noise that must not corrupt protocol'",
      "Write-Output 'diagnostic line'",
      "[ordered]@{ workerPid = $PID; tenantId = $job.tenantId; seq = $job.seq } | ConvertTo-Json -Compress",
    ].join("\n"),
    "utf8",
  );

  // Failing worker: throws a terminating error.
  await writeFile(
    path.join(dir, "fail-worker.ps1"),
    [
      "param([Parameter(Mandatory)][string]$JobFile)",
      "throw 'simulated worker failure'",
    ].join("\n"),
    "utf8",
  );

  // Unpooled entrypoint: test-tenant-connection.ps1 always runs one-shot.
  await writeFile(
    path.join(dir, "test-tenant-connection.ps1"),
    [
      "param([Parameter(Mandatory)][string]$JobFile)",
      "[ordered]@{ workerPid = $PID; unpooled = $true } | ConvertTo-Json -Compress",
    ].join("\n"),
    "utf8",
  );

  return dir;
}

afterEach(async () => {
  while (activePools.length > 0) {
    activePools.pop()!.close();
  }
  while (cleanupDirs.length > 0) {
    await rm(cleanupDirs.pop()!, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("FeatureWorkerPool", () => {
  it("reuses one warm pwsh process for the same tenant and purpose, and isolates different purposes/tenants", async () => {
    const workersDir = await makeTempWorkersDir();
    const pool = new FeatureWorkerPool({ workersDir });
    activePools.push(pool);

    const reader1 = await pool.run<{ workerPid: number; seq: number }>("echo-pid.ps1", {
      tenantId: "tenant-a",
      credential: { purpose: "reader" },
      seq: 1,
    });
    const reader2 = await pool.run<{ workerPid: number; seq: number }>("echo-pid.ps1", {
      tenantId: "tenant-a",
      credential: { purpose: "reader" },
      seq: 2,
    });
    expect(reader2.workerPid).toBe(reader1.workerPid);
    expect(reader2.seq).toBe(2);

    // Operator credential gets its own isolated host process.
    const operator1 = await pool.run<{ workerPid: number }>("echo-pid.ps1", {
      tenantId: "tenant-a",
      credential: { purpose: "operator" },
      seq: 3,
    });
    expect(operator1.workerPid).not.toBe(reader1.workerPid);

    // A different tenant gets its own isolated host process.
    const tenantB = await pool.run<{ workerPid: number }>("echo-pid.ps1", {
      tenantId: "tenant-b",
      credential: { purpose: "reader" },
      seq: 4,
    });
    expect(tenantB.workerPid).not.toBe(reader1.workerPid);
    expect(pool.activeHostCount).toBe(3);

    pool.close();
    expect(pool.activeHostCount).toBe(0);
  }, 30_000);

  it("serializes concurrent calls on the same host and recovers cleanly after a script error", async () => {
    const workersDir = await makeTempWorkersDir();
    const pool = new FeatureWorkerPool({ workersDir });
    activePools.push(pool);

    const [a, b, c] = await Promise.all([
      pool.run<{ workerPid: number; seq: number }>("echo-pid.ps1", { tenantId: "tenant-a", seq: 10 }),
      pool.run<{ workerPid: number; seq: number }>("echo-pid.ps1", { tenantId: "tenant-a", seq: 20 }),
      pool.run<{ workerPid: number; seq: number }>("echo-pid.ps1", { tenantId: "tenant-a", seq: 30 }),
    ]);

    expect([a.seq, b.seq, c.seq]).toEqual([10, 20, 30]);
    expect(a.workerPid).toBe(b.workerPid);
    expect(b.workerPid).toBe(c.workerPid);

    // A failing worker rejects with FeatureWorkerError and diagnostics, without killing future calls.
    await expect(pool.run("fail-worker.ps1", { tenantId: "tenant-a" })).rejects.toMatchObject({
      code: "worker.failed",
      diagnostics: expect.stringContaining("simulated worker failure"),
    });

    const afterError = await pool.run<{ workerPid: number; seq: number }>("echo-pid.ps1", {
      tenantId: "tenant-a",
      seq: 40,
    });
    expect(afterError.seq).toBe(40);
    expect(afterError.workerPid).toBe(a.workerPid);
  }, 30_000);

  it("runs excluded entrypoints like test-tenant-connection.ps1 outside the warm pool", async () => {
    const workersDir = await makeTempWorkersDir();
    const pool = new FeatureWorkerPool({ workersDir });
    activePools.push(pool);

    expect(pool.canPool("test-tenant-connection.ps1")).toBe(false);
    expect(pool.canPool("echo-pid.ps1", { onProgressLine: () => undefined })).toBe(false);

    const res = await pool.run<{ workerPid: number; unpooled: boolean }>("test-tenant-connection.ps1", {
      tenantId: "tenant-a",
    });
    expect(res.unpooled).toBe(true);
    expect(pool.activeHostCount).toBe(0);

    await expect(pool.run("../escape.ps1", { tenantId: "tenant-a" })).rejects.toBeInstanceOf(FeatureWorkerError);
  }, 30_000);
});
