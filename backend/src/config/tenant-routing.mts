/**
 * DBT-02A: offline routing contract. No pg imports, environment reads, live
 * secrets, HTTP integration or business transaction authority. Only trusted
 * server adapters may be supplied. A successful route is a routing hint,
 * never permission to execute a query.
 */
export type Environment = "test" | "staging" | "production";
export type TenantRole = "admin" | "Fleet Manager" | "Finance Manager" | "Driver";
export interface RoutingAdapters {
  // Must authenticate the opaque proof and return current server authority,
  // including session expiry/revocation and directory binding; no cache fallback.
  readAuthority(proof: string, selectedOrganizationId: string): Promise<unknown>;
  readRegistry(organizationId: string): Promise<unknown>;
}
export interface TenantRoute {
  readonly environment: Environment;
  readonly organizationId: string;
  readonly membershipId: string;
  readonly userId: number;
  readonly sessionVersion: string;
  readonly membershipVersion: string;
  readonly role: TenantRole;
  readonly locatorId: string;
  readonly endpointId: string;
  readonly credentialGeneration: string;
  readonly secretReference: string;
}
export class TenantRouteDenied extends Error {
  readonly code = "TENANT_ROUTE_DENIED";
  constructor() {
    super("Tenant routing unavailable or unauthorized");
    this.name = "TenantRouteDenied";
  }
}
const issued = new WeakSet<object>();
const roles = new Set<string>(["admin", "Fleet Manager", "Finance Manager", "Driver"]);
function deny(): never { throw new TenantRouteDenied(); }
function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) deny();
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) deny();
  return value as Record<string, unknown>;
}
function field(row: Record<string, unknown>, key: string): unknown {
  // Reject inherited and accessor values at the adapter boundary.
  const descriptor = Object.getOwnPropertyDescriptor(row, key);
  if (!descriptor || !Object.hasOwn(descriptor, "value")) deny();
  return descriptor.value as unknown;
}
function positiveId(value: unknown): string {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,18}$/.test(value) ||
      BigInt(value) > 9223372036854775807n) deny();
  return value;
}
function userId(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) ||
      value < 1 || value > 2147483647) deny();
  return value;
}
function opaqueId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value)) deny();
  return value;
}
function sessionVersion(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) deny();
  return value;
}
function tenantRole(value: unknown): TenantRole {
  if (typeof value !== "string" || !roles.has(value)) deny();
  return value as TenantRole;
}
function environment(value: unknown): Environment {
  if (value !== "test" && value !== "staging" && value !== "production") deny();
  return value;
}
function requireEqual(actual: unknown, expected: unknown): void {
  if (actual !== expected) deny();
}
/** Internal only: do not serialize the descriptor, which contains a secret reference. */
export async function resolveTenantRoute(
  configuredEnvironment: Environment,
  proof: unknown,
  selectedOrganizationId: unknown,
  adapters: RoutingAdapters
): Promise<Readonly<TenantRoute>> {
  try {
    const env = environment(configuredEnvironment);
    const org = positiveId(selectedOrganizationId);
    if (typeof proof !== "string" || proof.length < 1 || proof.length > 4096) deny();
    const authority = record(await adapters.readAuthority(proof, org));
    requireEqual(field(authority, "organizationId"), org);
    requireEqual(field(authority, "accountStatus"), "approved");
    requireEqual(field(authority, "sessionStatus"), "active");
    requireEqual(field(authority, "directoryStatus"), "approved");
    const member = positiveId(field(authority, "membershipId"));
    const uid = userId(field(authority, "userId"));
    const session = sessionVersion(field(authority, "sessionVersion"));
    const version = positiveId(field(authority, "membershipVersion"));
    const role = tenantRole(field(authority, "role"));
    const registry = record(await adapters.readRegistry(org));
    requireEqual(field(registry, "organizationId"), org);
    requireEqual(field(registry, "environment"), env);
    requireEqual(field(registry, "status"), "ready");
    const route: TenantRoute = Object.freeze({
      environment: env, organizationId: org, membershipId: member, userId: uid,
      sessionVersion: session, membershipVersion: version, role,
      locatorId: opaqueId(field(registry, "locatorId")),
      endpointId: opaqueId(field(registry, "endpointId")),
      credentialGeneration: positiveId(field(registry, "credentialGeneration")),
      secretReference: opaqueId(field(registry, "secretReference"))
    });
    issued.add(route);
    return route;
  } catch {
    // Neither adapter exceptions nor connection details may escape.
    deny();
  }
}
/**
 * Pure comparison for the future secret-manager adapter. It does not resolve
 * credentials, establish a connection, or authorize business work.
 */
export function assertSecretBinding(route: TenantRoute, observed: unknown): void {
  try {
    if (!issued.has(route)) deny();
    const row = record(observed);
    for (const key of ["environment", "organizationId", "locatorId",
      "endpointId", "credentialGeneration", "secretReference"] as const) {
      requireEqual(field(row, key), route[key]);
    }
  } catch { deny(); }
}
/** Fresh authoritative registry row must be ready and exactly match the issued binding. */
export function assertRegistryBinding(route: TenantRoute, observed: unknown): void {
  try {
    assertSecretBinding(route, observed);
    requireEqual(field(record(observed), "status"), "ready");
  } catch { deny(); }
}
/**
 * Pure comparison of a future same-client, transaction-local observation.
 * The adapter must actually read the immutable marker and lock local authority;
 * this function alone is not proof of a database connection or authorization.
 */
export function assertTenantObservation(route: TenantRoute, observed: unknown): void {
  try {
    if (!issued.has(route)) deny();
    const row = record(observed);
    for (const key of ["environment", "organizationId", "locatorId",
      "endpointId", "membershipId", "userId", "membershipVersion", "role"] as const) {
      requireEqual(field(row, key), route[key]);
    }
    requireEqual(field(row, "organizationStatus"), "active");
    requireEqual(field(row, "membershipStatus"), "approved");
  } catch { deny(); }
}
