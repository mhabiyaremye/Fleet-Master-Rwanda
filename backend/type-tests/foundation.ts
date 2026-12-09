// Compile-only proof of the Node 24 declarations and strict tenant typing.
// Not imported by server.js; no application or database side effects.
import type { IncomingMessage } from "node:http";

type TenantReference = Readonly<{ organizationId: string; databaseKey: string }>;
const reference: TenantReference = { organizationId: "synthetic-a", databaseKey: "test-a" };

function getMethod(request: IncomingMessage): string | undefined {
  return request.method;
}

// @ts-expect-error Numeric IDs cannot satisfy the declared string contract.
const invalidReference: TenantReference = { organizationId: 1, databaseKey: "test-a" };
// @ts-expect-error Strict null checking must remain enabled.
const invalidDatabaseKey: string = null;

void [reference, getMethod, invalidReference, invalidDatabaseKey];
