import { describe, expect, it } from "vitest";
import {
  FRAMEWORK_CONTROL_DECISIONS,
  isFrameworkControlDecision,
} from "./frameworks.js";
import {
  getSspObjective,
  getSspObjectivesForPractice,
  isSspObjectiveStatus,
  SSP_OBJECTIVES,
  SSP_PRACTICES,
} from "./ssp.js";

describe("NIST SP 800-171A assessment objectives catalog", () => {
  it("contains exactly 320 official assessment objectives across all 110 CMMC L2 practices", () => {
    expect(SSP_PRACTICES).toHaveLength(110);
    expect(SSP_OBJECTIVES).toHaveLength(320);

    const practiceIds = new Set(SSP_PRACTICES.map((p) => p.id));
    const seenObjectiveIds = new Set<string>();

    for (const obj of SSP_OBJECTIVES) {
      expect(practiceIds.has(obj.practiceId)).toBe(true);
      expect(seenObjectiveIds.has(obj.id)).toBe(false);
      seenObjectiveIds.add(obj.id);
      expect(obj.statement.trim().length).toBeGreaterThan(5);
      expect(getSspObjective(obj.id)).toEqual(obj);
    }

    for (const practice of SSP_PRACTICES) {
      const list = getSspObjectivesForPractice(practice.id);
      expect(list.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("validates objective status values and includes inherited framework decision", () => {
    expect(isSspObjectiveStatus("met")).toBe(true);
    expect(isSspObjectiveStatus("not-met")).toBe(true);
    expect(isSspObjectiveStatus("not-applicable")).toBe(true);
    expect(isSspObjectiveStatus("not-assessed")).toBe(true);
    expect(isSspObjectiveStatus("invalid")).toBe(false);

    expect(FRAMEWORK_CONTROL_DECISIONS).toContain("inherited");
    expect(isFrameworkControlDecision("inherited")).toBe(true);
    expect(isFrameworkControlDecision("bogus")).toBe(false);
  });
});
