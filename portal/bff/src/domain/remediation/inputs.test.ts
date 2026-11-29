// T-0983 — per-tenant remediation inputs: validation and resolution.
import { describe, expect, it } from "vitest";
import {
  MAX_INPUT_LIST_LENGTH,
  REMEDIATION_INPUT_SHARED,
  RemediationInputError,
  actionParameters,
  buildApplyParameters,
  parseRemediationInputWrite,
  registryCheck,
  resolveActionInputs,
  shapeForParameter,
  type InputAction,
  type StoredRemediationInput,
} from "./inputs.js";

function stored(check: string, name: string, value: StoredRemediationInput["value"]): StoredRemediationInput {
  return { check, name, value, updatedBy: "operator-1", updatedAt: "2026-11-29T00:00:00.000Z" };
}

function action(id: string, check: string, parameters: unknown[] | undefined): InputAction {
  return { id, check, result: parameters === undefined ? { mode: "automated" } : { mode: "automated", parameters } };
}

const BREAK_GLASS = { name: "BreakGlassAccountId", type: "String[]", mandatory: true, sets: [], validValues: [] };
const NOTIFY = { name: "NotifyAddress", type: "String", mandatory: true, sets: [], validValues: [] };
const OPTIONAL_NAME = { name: "PolicyName", type: "String", mandatory: false, sets: [], validValues: [] };
// A fix that takes an allow list, or a block list, or switches the feature off.
const ALLOW = { name: "AllowedDomain", type: "String[]", mandatory: false, sets: ["Allow"], validValues: [] };
const BLOCK = { name: "BlockedDomain", type: "String[]", mandatory: false, sets: ["Block"], validValues: [] };
const OFF = { name: "DisableSharing", type: "SwitchParameter", mandatory: false, sets: ["Off"], validValues: [] };

describe("registryCheck", () => {
  it("drops the finding sub-number", () => {
    expect(registryCheck("CA-MFA-ADMIN-001.1")).toBe("CA-MFA-ADMIN-001");
    expect(registryCheck("CA-MFA-ADMIN-001")).toBe("CA-MFA-ADMIN-001");
  });
});

describe("actionParameters", () => {
  it("reads the inputs the plan recorded and ignores malformed entries", () => {
    const result = { parameters: [BREAK_GLASS, { type: "String" }, "nonsense", { name: "Action", validValues: ["Reject", 5] }] };
    expect(actionParameters(result)).toEqual([
      BREAK_GLASS,
      { name: "Action", type: "", mandatory: false, sets: [], validValues: ["Reject"] },
    ]);
  });

  it("returns nothing for an action with no recorded inputs", () => {
    expect(actionParameters(null)).toEqual([]);
    expect(actionParameters({ mode: "manual" })).toEqual([]);
  });
});

describe("resolveActionInputs", () => {
  it("gives every check that takes the input the tenant-wide value", () => {
    const inputs = [stored(REMEDIATION_INPUT_SHARED, "BreakGlassAccountId", ["id-1", "id-2"])];
    const resolved = resolveActionInputs(action("a1", "CA-MFA-ADMIN-001.1", [BREAK_GLASS]), inputs);
    expect(resolved.missing).toEqual([]);
    expect(resolved.inputs[0]).toMatchObject({ value: ["id-1", "id-2"], source: "tenant" });
  });

  it("prefers a value stored for the check over the tenant-wide one", () => {
    const inputs = [
      stored(REMEDIATION_INPUT_SHARED, "BreakGlassAccountId", ["shared"]),
      stored("CA-MFA-ADMIN-001", "BreakGlassAccountId", ["own"]),
    ];
    const resolved = resolveActionInputs(action("a1", "CA-MFA-ADMIN-001.1", [BREAK_GLASS]), inputs);
    expect(resolved.inputs[0]).toMatchObject({ value: ["own"], source: "check" });
  });

  it("does not use another check's value", () => {
    const inputs = [stored("CA-LEGACYAUTH-001", "BreakGlassAccountId", ["other"])];
    const resolved = resolveActionInputs(action("a1", "CA-MFA-ADMIN-001.1", [BREAK_GLASS]), inputs);
    expect(resolved.missing).toEqual(["BreakGlassAccountId"]);
    expect(resolved.inputs[0]).toMatchObject({ value: null, source: null });
  });

  it("lists a mandatory input with no value as missing, and leaves an optional one out of the list", () => {
    const resolved = resolveActionInputs(action("a1", "DEFENDER-OUTBOUND-001.1", [NOTIFY, OPTIONAL_NAME]), []);
    expect(resolved.missing).toEqual(["NotifyAddress"]);
  });

  it("treats an empty stored value as no value", () => {
    const inputs = [stored(REMEDIATION_INPUT_SHARED, "BreakGlassAccountId", []), stored(REMEDIATION_INPUT_SHARED, "NotifyAddress", "  ")];
    const resolved = resolveActionInputs(action("a1", "X-Y-001.1", [BREAK_GLASS, NOTIFY]), inputs);
    expect(resolved.missing).toEqual(["BreakGlassAccountId", "NotifyAddress"]);
  });
});

describe("alternative inputs", () => {
  const sharing = action("a1", "SPO-SHARING-003.1", [OPTIONAL_NAME, ALLOW, BLOCK, OFF]);

  it("lists the alternatives when none is set, and nothing as plainly missing", () => {
    const resolved = resolveActionInputs(sharing, []);
    expect(resolved.missing).toEqual([]);
    expect(resolved.missingOneOf).toEqual(["AllowedDomain", "BlockedDomain", "DisableSharing"]);
  });

  it("is satisfied by any one alternative", () => {
    expect(resolveActionInputs(sharing, [stored("*", "BlockedDomain", ["bad.example"])]).missingOneOf).toEqual([]);
    expect(resolveActionInputs(sharing, [stored("*", "DisableSharing", true)]).missingOneOf).toEqual([]);
  });

  it("does not count a switch left off as a choice", () => {
    expect(resolveActionInputs(sharing, [stored("*", "DisableSharing", false)]).missingOneOf).toHaveLength(3);
  });

  it("sends one alternative when values exist for two, and never the unchosen one", () => {
    const inputs = [stored("*", "AllowedDomain", ["partner.example"]), stored("*", "BlockedDomain", ["bad.example"])];
    expect(buildApplyParameters([sharing], inputs)).toEqual({ a1: { AllowedDomain: ["partner.example"] } });
  });

  it("sends an optional input beside the chosen alternative", () => {
    const inputs = [stored("*", "BlockedDomain", ["bad.example"]), stored("SPO-SHARING-003", "PolicyName", "Sharing")];
    expect(buildApplyParameters([sharing], inputs)).toEqual({ a1: { BlockedDomain: ["bad.example"], PolicyName: "Sharing" } });
  });

  it("has no alternatives to report for an action with none", () => {
    expect(resolveActionInputs(action("a2", "CA-MFA-ADMIN-001.1", [BREAK_GLASS]), []).missingOneOf).toEqual([]);
  });
});

describe("shapeForParameter", () => {
  it("wraps a single string for a list input and unwraps a one-item list for a single-value input", () => {
    expect(shapeForParameter("id-1", "String[]")).toEqual(["id-1"]);
    expect(shapeForParameter(["soc@example.com"], "String")).toBe("soc@example.com");
  });

  it("leaves switches, numbers and longer lists as stored", () => {
    expect(shapeForParameter(true, "SwitchParameter")).toBe(true);
    expect(shapeForParameter(30, "Int32")).toBe(30);
    expect(shapeForParameter(["a", "b"], "String")).toEqual(["a", "b"]);
  });
});

describe("buildApplyParameters", () => {
  it("keys the values by action and sends only the inputs each action takes", () => {
    const inputs = [
      stored(REMEDIATION_INPUT_SHARED, "BreakGlassAccountId", ["id-1"]),
      stored(REMEDIATION_INPUT_SHARED, "NotifyAddress", "soc@example.com"),
    ];
    const actions = [
      action("a1", "CA-MFA-ADMIN-001.1", [BREAK_GLASS]),
      action("a2", "DEFENDER-OUTBOUND-001.1", [NOTIFY]),
      action("a3", "EXO-MAILTIPS-001.1", undefined),
    ];
    expect(buildApplyParameters(actions, inputs)).toEqual({
      a1: { BreakGlassAccountId: ["id-1"] },
      a2: { NotifyAddress: "soc@example.com" },
    });
  });

  it("is empty when nothing is stored", () => {
    expect(buildApplyParameters([action("a1", "CA-MFA-ADMIN-001.1", [BREAK_GLASS])], [])).toEqual({});
  });
});

describe("parseRemediationInputWrite", () => {
  it("accepts a tenant-wide list and trims and de-duplicates it", () => {
    expect(
      parseRemediationInputWrite({ check: "*", name: "BreakGlassAccountId", value: [" id-1 ", "id-2", "id-1", ""] }),
    ).toEqual({ check: "*", name: "BreakGlassAccountId", value: ["id-1", "id-2"] });
  });

  it("stores a value against the registry check, not the sub-numbered finding", () => {
    expect(parseRemediationInputWrite({ check: "SPO-SHARING-003.1", name: "AllowedDomain", value: "partner.example" }).check).toBe(
      "SPO-SHARING-003",
    );
  });

  it("accepts true, false and numbers", () => {
    expect(parseRemediationInputWrite({ check: "*", name: "DisableFederation", value: false }).value).toBe(false);
    expect(parseRemediationInputWrite({ check: "*", name: "Days", value: 30 }).value).toBe(30);
  });

  it("reads null, an empty string and an empty list as a request to clear", () => {
    for (const value of [null, "", "   ", [], [""]]) {
      expect(parseRemediationInputWrite({ check: "*", name: "NotifyAddress", value }).value).toBeNull();
    }
  });

  it.each([
    [{ name: "X", value: "v" }, "check"],
    [{ check: "not a check", name: "X", value: "v" }, "check"],
    [{ check: "*", value: "v" }, "name"],
    [{ check: "*", name: "Bad-Name", value: "v" }, "name"],
    [{ check: "*", name: "1Leading", value: "v" }, "name"],
    [{ check: "*", name: "X" }, "value"],
    [{ check: "*", name: "X", value: { nested: true } }, "value"],
    [{ check: "*", name: "X", value: [1, 2] }, "value"],
    [{ check: "*", name: "X", value: "v".repeat(2001) }, "value"],
    [{ check: "*", name: "X", value: Array.from({ length: MAX_INPUT_LIST_LENGTH + 1 }, (_, i) => `v${i}`) }, "value"],
  ])("rejects %j on field %s", (body, field) => {
    let thrown: unknown;
    try {
      parseRemediationInputWrite(body as Record<string, unknown>);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(RemediationInputError);
    expect((thrown as RemediationInputError).field).toBe(field);
  });
});
