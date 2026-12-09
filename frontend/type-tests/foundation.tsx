// Compile-only proof: strict TS, React JSX and browser types are active.
// This file is not imported into the application or bundled by Vite.
import type { ReactElement } from "react";

type AccountStatus = "pending" | "approved" | "deactivated" | "rejected";

const status: AccountStatus = "pending";
const element: ReactElement = <button type="button">{status}</button>;
const browserLocation: Location = window.location;
const development: boolean = import.meta.env.DEV;

// @ts-expect-error Invalid account status must not type-check.
const invalidStatus: AccountStatus = "active";
// @ts-expect-error Strict null checking must remain enabled.
const invalidLabel: string = null;

void [element, browserLocation, development, invalidStatus, invalidLabel];
