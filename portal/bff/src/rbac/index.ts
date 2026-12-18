export {
  AdminPermission,
  PERMISSIONS,
  ROLE_IDS,
  ROLE_PERMISSIONS,
  RunPermissions,
  isRoleId,
  permissionsForRoles,
  type Permission,
  type RoleId,
} from "./roles.js";
export {
  ALL_TENANTS,
  intersectTenantScope,
  isTenantAllowed,
  tenantScope,
  type TenantScope,
} from "./scope.js";
export {
  RbacErrorCodes,
  RunActions,
  hasPermission,
  isAdmin,
  requirePermission,
  requireRunAccess,
  requireScopeAccess,
  requireTenantInScope,
  type Caller,
  type ScopeAccessCheck,
  type RunAction,
} from "./authorize.js";
