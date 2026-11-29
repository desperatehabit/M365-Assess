// Per-tenant remediation inputs (T-0983).
//
// Some remediations need a value only the tenant can supply: the break-glass
// accounts a Conditional Access policy must exclude, an allowed domain, a
// notification address. The plan worker records which inputs each action takes
// (`result.parameters`). The values are stored per tenant, either for one check
// or shared by every check that takes an input of that name, and this module
// works out which value each action gets. The apply route sends the result to
// the worker; nothing here talks to a tenant.

/** The check key that marks a stored value as shared by every check in the tenant. */
export const REMEDIATION_INPUT_SHARED = "*";

export const REMEDIATION_INPUT_INVALID = "remediation.input_invalid";

export const MAX_INPUT_NAME_LENGTH = 64;
export const MAX_INPUT_TEXT_LENGTH = 2000;
export const MAX_INPUT_LIST_LENGTH = 200;

export type RemediationInputValue = string | number | boolean | readonly string[];

export interface StoredRemediationInput {
  /** Registry check the value is for, or REMEDIATION_INPUT_SHARED. */
  readonly check: string;
  readonly name: string;
  readonly value: RemediationInputValue;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

/** One input an action takes, as the plan worker recorded it. */
export interface ActionParameter {
  readonly name: string;
  readonly type: string;
  /** Required on every run. */
  readonly mandatory: boolean;
  /**
   * Alternatives this input belongs to. A fix that offers a choice (an allow list
   * or a block list) lists each option under its own name here, and needs exactly
   * one of them supplied.
   */
  readonly sets: readonly string[];
  readonly validValues: readonly string[];
}

export interface ResolvedInput extends ActionParameter {
  /** The value the action will be given, or null when none is stored. */
  readonly value: RemediationInputValue | null;
  /** Where the value came from: this check's own value, or the tenant-wide one. */
  readonly source: "check" | "tenant" | null;
}

export interface ResolvedActionInputs {
  readonly actionId: string;
  readonly check: string;
  readonly inputs: readonly ResolvedInput[];
  /** Mandatory inputs with no stored value. The action cannot run until they are set. */
  readonly missing: readonly string[];
  /**
   * The action's alternative inputs, when none of them has a value: setting any one
   * lets it run. Empty when the action has no alternatives or one is already set.
   */
  readonly missingOneOf: readonly string[];
}

export interface InputAction {
  readonly id: string;
  readonly check: string;
  readonly result: Record<string, unknown> | null;
}

export class RemediationInputError extends Error {
  readonly code = REMEDIATION_INPUT_INVALID;
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = "RemediationInputError";
  }
}

const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9]*$/;
const CHECK_PATTERN = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)+-\d{3}$/;

/** Findings carry a sub-numbered check ("CA-MFA-ADMIN-001.1"); inputs are stored for the registry check. */
export function registryCheck(check: string): string {
  return check.replace(/\.\d+$/, "");
}

/** The inputs an action takes, read from the plan worker's `result.parameters`. */
export function actionParameters(result: Record<string, unknown> | null): ActionParameter[] {
  const raw = result?.["parameters"];
  if (!Array.isArray(raw)) return [];
  const parameters: ActionParameter[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const name = record["name"];
    if (typeof name !== "string" || name === "") continue;
    const validValues = Array.isArray(record["validValues"])
      ? record["validValues"].filter((value): value is string => typeof value === "string" && value !== "")
      : [];
    const sets = Array.isArray(record["sets"])
      ? record["sets"].filter((value): value is string => typeof value === "string" && value !== "")
      : [];
    parameters.push({
      name,
      type: typeof record["type"] === "string" ? record["type"] : "",
      mandatory: record["mandatory"] === true,
      sets,
      validValues,
    });
  }
  return parameters;
}

function isEmpty(value: RemediationInputValue | null | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function isListType(type: string): boolean {
  return type.endsWith("[]");
}

function isSwitchType(type: string): boolean {
  const lower = type.toLowerCase();
  return lower === "switchparameter" || lower === "switch" || lower === "boolean" || lower === "bool";
}

/**
 * Shapes a stored value for the input it is given to: one string becomes a
 * one-item list for a list input, and a one-item list becomes its item for a
 * single-value input. Anything else is passed as stored and the script's own
 * parameter binding decides.
 */
export function shapeForParameter(value: RemediationInputValue, type: string): RemediationInputValue {
  if (isListType(type)) {
    if (typeof value === "string") return [value];
    return value;
  }
  if (Array.isArray(value) && value.length === 1 && !isSwitchType(type)) return value[0] as string;
  return value;
}

/** Works out the value each of an action's inputs gets. A value for the check wins over the tenant-wide one. */
export function resolveActionInputs(
  action: InputAction,
  stored: readonly StoredRemediationInput[],
): ResolvedActionInputs {
  const key = registryCheck(action.check);
  const inputs: ResolvedInput[] = [];
  const missing: string[] = [];
  for (const parameter of actionParameters(action.result)) {
    const own = stored.find((row) => row.check === key && row.name === parameter.name && !isEmpty(row.value));
    const shared = stored.find(
      (row) => row.check === REMEDIATION_INPUT_SHARED && row.name === parameter.name && !isEmpty(row.value),
    );
    const chosen = own ?? shared;
    if (chosen === undefined) {
      inputs.push({ ...parameter, value: null, source: null });
      if (parameter.mandatory) missing.push(parameter.name);
      continue;
    }
    inputs.push({
      ...parameter,
      value: shapeForParameter(chosen.value, parameter.type),
      source: own !== undefined ? "check" : "tenant",
    });
  }
  const alternatives = alternativeSets(inputs);
  const missingOneOf =
    alternatives.size > 0 && suppliedSet(inputs, alternatives) === null
      ? inputs.filter((input) => input.sets.length > 0).map((input) => input.name)
      : [];
  return { actionId: action.id, check: action.check, inputs, missing, missingOneOf };
}

/** Alternative name -> the inputs it needs, in the order the plan lists them. */
function alternativeSets(inputs: readonly ResolvedInput[]): Map<string, string[]> {
  const sets = new Map<string, string[]>();
  for (const input of inputs) {
    for (const set of input.sets) {
      const names = sets.get(set) ?? [];
      names.push(input.name);
      sets.set(set, names);
    }
  }
  return sets;
}

/** A value that selects an alternative: a switch left off does not. */
function selects(input: ResolvedInput): boolean {
  return input.value !== null && input.value !== false;
}

/** The first alternative whose inputs all have a value, or null. */
function suppliedSet(inputs: readonly ResolvedInput[], sets: Map<string, string[]>): string | null {
  for (const [set, names] of sets) {
    if (names.every((name) => inputs.some((input) => input.name === name && selects(input)))) return set;
  }
  return null;
}

/**
 * The `parameters` block of an apply job: action id -> input name -> value, for
 * every action that has at least one stored value. An action's inputs are only
 * the ones the plan lists for it, so a tenant-wide value never reaches a script
 * that does not take it.
 */
export function buildApplyParameters(
  actions: readonly InputAction[],
  stored: readonly StoredRemediationInput[],
): Record<string, Record<string, RemediationInputValue>> {
  const parameters: Record<string, Record<string, RemediationInputValue>> = {};
  for (const action of actions) {
    const values: Record<string, RemediationInputValue> = {};
    const resolved = resolveActionInputs(action, stored).inputs;
    // A fix takes one alternative. When values exist for more than one (a tenant-wide
    // allow list and a block list), the first complete one is sent and the rest are
    // left out, or the script would refuse the combination.
    const alternatives = alternativeSets(resolved);
    const chosen = suppliedSet(resolved, alternatives);
    for (const input of resolved) {
      if (input.value === null) continue;
      if (input.sets.length > 0 && (chosen === null || !input.sets.includes(chosen))) continue;
      values[input.name] = input.value;
    }
    if (Object.keys(values).length > 0) parameters[action.id] = values;
  }
  return parameters;
}

export interface RemediationInputWrite {
  readonly check: string;
  readonly name: string;
  /** null clears the stored value. */
  readonly value: RemediationInputValue | null;
}

function parseValue(raw: unknown): RemediationInputValue | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) throw new RemediationInputError("value", "Field 'value' must be a finite number");
    return raw;
  }
  if (typeof raw === "string") {
    if (raw.length > MAX_INPUT_TEXT_LENGTH) {
      throw new RemediationInputError("value", `Field 'value' must be at most ${MAX_INPUT_TEXT_LENGTH} characters`);
    }
    const trimmed = raw.trim();
    return trimmed === "" ? null : trimmed;
  }
  if (Array.isArray(raw)) {
    if (raw.length > MAX_INPUT_LIST_LENGTH) {
      throw new RemediationInputError("value", `Field 'value' must have at most ${MAX_INPUT_LIST_LENGTH} items`);
    }
    const items: string[] = [];
    for (const item of raw) {
      if (typeof item !== "string") {
        throw new RemediationInputError("value", "Field 'value' must be a list of strings");
      }
      if (item.length > MAX_INPUT_TEXT_LENGTH) {
        throw new RemediationInputError("value", `Each item of 'value' must be at most ${MAX_INPUT_TEXT_LENGTH} characters`);
      }
      const trimmed = item.trim();
      if (trimmed !== "" && !items.includes(trimmed)) items.push(trimmed);
    }
    return items.length === 0 ? null : items;
  }
  throw new RemediationInputError("value", "Field 'value' must be a string, a number, true or false, or a list of strings");
}

/** Validates a write. `check` is a registry check, or "*" for a tenant-wide value. */
export function parseRemediationInputWrite(body: Record<string, unknown>): RemediationInputWrite {
  const rawCheck = body["check"];
  if (typeof rawCheck !== "string" || rawCheck === "") {
    throw new RemediationInputError("check", "Field 'check' is required: a check, or \"*\" for every check in the tenant");
  }
  const check = rawCheck === REMEDIATION_INPUT_SHARED ? rawCheck : registryCheck(rawCheck.trim());
  if (check !== REMEDIATION_INPUT_SHARED && !CHECK_PATTERN.test(check)) {
    throw new RemediationInputError("check", `Field 'check' is not a check: ${rawCheck}`);
  }

  const name = body["name"];
  if (typeof name !== "string" || name === "") {
    throw new RemediationInputError("name", "Field 'name' is required");
  }
  if (name.length > MAX_INPUT_NAME_LENGTH || !NAME_PATTERN.test(name)) {
    throw new RemediationInputError("name", "Field 'name' must be an input name: letters and digits, starting with a letter");
  }

  if (!("value" in body)) {
    throw new RemediationInputError("value", "Field 'value' is required; send null to clear the input");
  }
  return { check, name, value: parseValue(body["value"]) };
}
