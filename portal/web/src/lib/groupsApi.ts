export type GroupType = "m365" | "security" | "mailEnabledSecurity" | "distribution" | "dynamic";

export function validateDynamicRule(rule: string): { valid: boolean; error?: string } {
  if (!rule || rule.trim().length === 0) {
    return { valid: false, error: "Dynamic membership rule cannot be empty." };
  }
  const trimmed = rule.trim();
  if (!trimmed.startsWith("(") || !trimmed.endsWith(")")) {
    return { valid: false, error: "Dynamic membership rule must be enclosed in parentheses." };
  }
  let depth = 0;
  for (const ch of trimmed) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (depth < 0) return { valid: false, error: "Mismatched parentheses in dynamic membership rule." };
  }
  if (depth !== 0) {
    return { valid: false, error: "Mismatched parentheses in dynamic membership rule." };
  }
  const opRegex = /-(eq|ne|contains|notContains|startsWith|notStartsWith|match|notMatch|in|notIn)\b/i;
  if (!opRegex.test(trimmed)) {
    return { valid: false, error: "Dynamic membership rule must contain a valid operator (-eq, -ne, -contains, etc.)." };
  }
  return { valid: true };
}

export type GroupPrincipalType = "user" | "group" | "device" | "servicePrincipal" | "contact" | "unknown";

export interface GroupPrincipal {
  readonly id: string;
  readonly displayName: string;
  readonly userPrincipalName?: string | null;
  readonly mail?: string | null;
  /** What the member is; absent on rows that came with the list payload. */
  readonly type?: GroupPrincipalType;
}

/** The owners and members of one group, read when its detail drawer opens. */
export interface GroupMembership {
  readonly tenantId: string;
  readonly groupId: string;
  readonly owners: readonly GroupPrincipal[];
  /** Total owners; null when rows were left out and the total could not be read. */
  readonly ownerCount: number | null;
  readonly ownersTruncated: boolean;
  readonly members: readonly GroupPrincipal[];
  /** Total members; null when rows were left out and the total could not be read. */
  readonly membershipCount: number | null;
  readonly membersTruncated: boolean;
}

export interface GroupItem {
  readonly id: string;
  readonly name: string;
  readonly displayName: string;
  readonly description: string;
  readonly type: GroupType;
  readonly groupType: GroupType;
  readonly membershipCount: number;
  readonly ownerCount: number;
  readonly hiddenFromAddressListsEnabled: boolean;
  readonly deliveryManagementEnabled: boolean;
  readonly grantSendOnBehalfTo?: readonly string[];
  readonly dynamicRule: string;
  readonly isDynamic: boolean;
  readonly mail?: string;
  readonly members?: readonly GroupPrincipal[];
  readonly owners?: readonly GroupPrincipal[];
}

export interface GroupsFilter {
  readonly type?: GroupType | "all" | "";
  readonly hidden?: boolean | string;
  readonly dynamic?: boolean | string;
  readonly membershipSize?: string;
  readonly search?: string;
  readonly cursor?: string | null;
  readonly limit?: number;
}

export interface GroupsPage {
  readonly tenantId: string;
  readonly totalCount: number;
  readonly items: readonly GroupItem[];
  readonly nextCursor: string | null;
}

export interface CreateGroupPayload {
  readonly displayName: string;
  readonly groupType: GroupType;
  readonly mailNickname?: string;
  readonly description?: string;
  readonly dynamicRule?: string;
  readonly hiddenFromAddressListsEnabled?: boolean;
  readonly requireSenderAuthenticationEnabled?: boolean;
  readonly grantSendOnBehalfTo?: readonly string[];
  readonly preview?: boolean;
}

export interface EditGroupPayload {
  readonly displayName?: string;
  readonly description?: string;
  readonly dynamicRule?: string;
  readonly preview?: boolean;
}

export interface ConvertGroupPayload {
  readonly targetType: GroupType;
  readonly groupType?: GroupType;
  readonly dynamicRule?: string;
  readonly mailNickname?: string;
  readonly preview?: boolean;
}

export interface GroupPlan {
  readonly action: "create" | "edit" | "delete" | "convert";
  readonly groupId?: string;
  readonly targetName: string;
  readonly before?: Record<string, unknown> | null;
  readonly after?: Record<string, unknown> | null;
  readonly diff: readonly string[];
  readonly valid: boolean;
  readonly dryRun: boolean;
  readonly requiresConfirmation: boolean;
}

export interface GroupCrudResult {
  readonly success: boolean;
  readonly plan: GroupPlan;
  readonly result?: Record<string, unknown>;
}

export async function listGroups(tenantId: string, filter?: GroupsFilter): Promise<GroupsPage> {
  const params = new URLSearchParams();
  if (filter?.type && filter.type !== "all") params.set("type", filter.type);
  if (filter?.hidden !== undefined && filter.hidden !== "all" && filter.hidden !== "") {
    params.set("hidden", String(filter.hidden));
  }
  if (filter?.dynamic !== undefined && filter.dynamic !== "all" && filter.dynamic !== "") {
    params.set("dynamic", String(filter.dynamic));
  }
  if (filter?.membershipSize && filter.membershipSize !== "all") {
    params.set("membershipSize", filter.membershipSize);
  }
  if (filter?.search) params.set("search", filter.search);
  if (filter?.cursor) params.set("cursor", filter.cursor);
  if (filter?.limit) params.set("limit", String(filter.limit));

  const query = params.toString();
  const url = `/v1/tenants/${encodeURIComponent(tenantId)}/groups${query ? `?${query}` : ""}`;
  const response = await fetch(url);
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw new Error(errorBody.message ?? `Failed to list groups: HTTP ${response.status}`);
  }
  return response.json();
}

/** Largest number of list pages followed by listAllGroups / getGroup (1000 groups per page). */
const MAX_GROUP_PAGES = 20;

/** Every group in the tenant, following the list endpoint's cursor. */
export async function listAllGroups(tenantId: string): Promise<GroupItem[]> {
  const items: GroupItem[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_GROUP_PAGES; page += 1) {
    const result: GroupsPage = await listGroups(tenantId, { limit: 1000, cursor });
    items.push(...result.items);
    if (!result.nextCursor) return items;
    cursor = result.nextCursor;
  }
  throw new Error(`Group list is longer than ${MAX_GROUP_PAGES * 1000} groups; refine the search`);
}

/**
 * One group by id. The BFF has no single-group read, so this pages through the list until
 * the group is found; it throws when the tenant has no such group.
 */
export async function getGroup(tenantId: string, groupId: string): Promise<GroupItem> {
  let cursor: string | null = null;
  for (let page = 0; page < MAX_GROUP_PAGES; page += 1) {
    const result: GroupsPage = await listGroups(tenantId, { limit: 1000, cursor });
    const found = result.items.find((g) => g.id === groupId);
    if (found) return found;
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  throw new Error(`Group ${groupId} was not found in this tenant`);
}

/** Owners and members of one group, read live. The groups list carries counts only. */
export async function getGroupMembership(tenantId: string, groupId: string): Promise<GroupMembership> {
  const url = `/v1/tenants/${encodeURIComponent(tenantId)}/groups/${encodeURIComponent(groupId)}/membership`;
  const response = await fetch(url);
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw new Error(errorBody.message ?? `Failed to load group membership: HTTP ${response.status}`);
  }
  return response.json();
}

export async function createGroup(tenantId: string, payload: CreateGroupPayload): Promise<GroupCrudResult | GroupPlan> {
  const url = `/v1/tenants/${encodeURIComponent(tenantId)}/groups`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.message ?? `Failed to create group: HTTP ${response.status}`);
  }
  return response.json();
}

export async function editGroup(tenantId: string, groupId: string, payload: EditGroupPayload): Promise<GroupCrudResult | GroupPlan> {
  const url = `/v1/tenants/${encodeURIComponent(tenantId)}/groups/${encodeURIComponent(groupId)}`;
  const response = await fetch(url, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.message ?? `Failed to edit group: HTTP ${response.status}`);
  }
  return response.json();
}

export async function deleteGroup(tenantId: string, groupId: string, confirmName: string, preview = false): Promise<GroupCrudResult | GroupPlan> {
  const url = `/v1/tenants/${encodeURIComponent(tenantId)}/groups/${encodeURIComponent(groupId)}`;
  const response = await fetch(url, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ confirmName, preview }),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.message ?? `Failed to delete group: HTTP ${response.status}`);
  }
  return response.json();
}

export async function convertGroup(
  tenantId: string,
  groupId: string,
  payload: ConvertGroupPayload,
): Promise<GroupCrudResult | GroupPlan> {
  const url = `/v1/tenants/${encodeURIComponent(tenantId)}/groups/${encodeURIComponent(groupId)}/convert`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.message ?? `Failed to convert group: HTTP ${response.status}`);
  }
  return response.json();
}

export interface GroupTemplateNaming {
  readonly prefix?: string;
  readonly suffix?: string;
  readonly pattern?: string;
  readonly conflictBehavior?: "block" | "appendSuffix";
}

export interface GroupTemplate {
  readonly id: string;
  readonly name: string;
  readonly groupType: GroupType;
  readonly naming: GroupTemplateNaming;
  readonly owners?: readonly string[];
  readonly members?: readonly string[];
  /**
   * Group settings the deploy reads: `dynamicRule` (the membership rule of a dynamic
   * template) and `deliveryManagement` (a distribution group accepts mail only from
   * senders inside the organization; on unless set to false).
   */
  readonly settings?: Record<string, unknown>;
  readonly licensing?: readonly string[];
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface DeployTargetPlan {
  readonly tenantId: string;
  readonly targetName: string;
  readonly diff: readonly string[];
  readonly valid: boolean;
  readonly conflict?: boolean;
  readonly conflictError?: string | null;
  /** Why the plan is not valid: the name conflict, or a dynamic template without a usable rule. */
  readonly error?: string | null;
  /** Owners and members this tenant will not accept. They do not block the deploy. */
  readonly warnings?: readonly string[];
}

export interface DeployPlanResponse {
  readonly templateId: string;
  readonly preview: boolean;
  readonly plans: readonly DeployTargetPlan[];
  readonly allValid: boolean;
}

export interface GroupTemplateDeploymentRecord {
  readonly id: string;
  readonly templateId: string;
  readonly tenantId: string;
  readonly state: "succeeded" | "failed" | "partial";
  readonly results: readonly Record<string, unknown>[];
  readonly createdBy: string;
}

export interface DeployExecutionResponse {
  readonly templateId: string;
  readonly success: boolean;
  readonly deployments: readonly GroupTemplateDeploymentRecord[];
}

export async function listGroupTemplates(): Promise<{ items: GroupTemplate[]; totalCount: number }> {
  const response = await fetch("/v1/group-templates");
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.message ?? `Failed to list templates: HTTP ${response.status}`);
  }
  return response.json();
}

export async function createGroupTemplate(data: Partial<GroupTemplate>): Promise<GroupTemplate> {
  const response = await fetch("/v1/group-templates", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.message ?? `Failed to create template: HTTP ${response.status}`);
  }
  return response.json();
}

export async function updateGroupTemplate(id: string, data: Partial<GroupTemplate>): Promise<GroupTemplate> {
  const response = await fetch(`/v1/group-templates/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.message ?? `Failed to update template: HTTP ${response.status}`);
  }
  return response.json();
}

export async function deleteGroupTemplate(id: string): Promise<{ deleted: boolean }> {
  const response = await fetch(`/v1/group-templates/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.message ?? `Failed to delete template: HTTP ${response.status}`);
  }
  return response.json();
}

export async function deployGroupTemplate(
  id: string,
  payload: { targets: string[]; variables?: Record<string, string>; preview?: boolean },
): Promise<DeployPlanResponse | DeployExecutionResponse> {
  const response = await fetch(`/v1/group-templates/${encodeURIComponent(id)}/deploy`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok && response.status !== 207) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.message ?? `Failed to deploy template: HTTP ${response.status}`);
  }
  return response.json();
}

export interface BulkMembershipPayload {
  readonly operation: "add" | "remove";
  readonly users: readonly string[];
  readonly preview?: boolean;
}

export interface BulkMembershipPlanResult {
  readonly tenantId: string;
  readonly groupId: string;
  readonly role: "members" | "owners";
  readonly operation: "add" | "remove";
  readonly total: number;
  readonly toAdd: number;
  readonly toRemove: number;
  readonly toSkip: number;
  readonly diff: readonly string[];
  readonly planRows: Array<{ user: string; action: string; reason: string }>;
  readonly dryRun: boolean;
}

export interface BulkMembershipExecutionResult {
  readonly success: boolean;
  readonly plan: BulkMembershipPlanResult;
  readonly results: Array<{ user: string; status: "added" | "removed" | "skipped" | "failed"; error?: string; reason?: string }>;
}

export async function invokeBulkMembership(
  tenantId: string,
  groupId: string,
  role: "members" | "owners",
  payload: BulkMembershipPayload,
): Promise<BulkMembershipPlanResult | BulkMembershipExecutionResult> {
  const response = await fetch(`/v1/tenants/${encodeURIComponent(tenantId)}/groups/${encodeURIComponent(groupId)}/${role}/bulk`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.message ?? `Bulk membership failed: HTTP ${response.status}`);
  }
  return response.json();
}

