# Frontend product delivery — 2026-12-02

Baseline: 8ee09b9e6c564cdf8cff3f2bdae8a0ef9c171782 (122 frontend + 181 backend regression tests; 132 responsive checks). Frontend first, backend learn-by-building later. New interface work must not invent records, imply persistent uploads or approvals, or activate unsupported role routes.

| Phase | Delivery | Exit evidence |
|---|---|---|
| A | Grouped fleet workspace, mobile drawer, collapsible desktop sidebar, breadcrumb | Existing five modules remain usable; responsive and keyboard tests |
| B | Operational overview and quick actions | Genuine vehicle records, unknown states handled |
| C | Independent vehicle profiles and vehicle-owned documents/history | Selected vehicle scoped; assigned driver reference only |
| D | Independent driver directory and profiles | Selected driver scoped; approved accounts distinct from eligibility |
| E | Shared document selection, review and contextual communication interfaces | Local preview only until private upload/retrieval and messaging APIs exist |
| F | Shared financial request and decision interfaces | Draft, submitted, review, returned/rejected, approved, reconciliation; no fictitious decisions |
| G | Maintenance and fuel interfaces | Preserve draft and existing maintenance integrations; explicitly identify approval enforcement as pending |
| H | Driver and Finance workspace foundations | No unsupported routes or authorization bypass |
| I | Validation and checkpoint | CI, browser layouts, contracts, deployment acceptance |

## Record ownership and role coordination

Vehicles own registration, technical/emissions inspection, insurance, maintenance and fuel history. Drivers own licence, personal documents and employee/operational records. Relationships use stable identifiers and explicit profile navigation; no automatic disclosure of driver licence or personal documents in vehicle profiles. Fleet Manager coordinates operations, Drivers upload their own documents and report activities, Finance reviews financial requests and reconciliation. Finance needs relevant cost evidence, not unrestricted personal-document access.

Financial approval controls paid work, never delays removal of an unsafe vehicle from service. Maintenance initiation must ultimately be server-authorized against the approved amount and request version. Approval is distinct from payment. Current backend supports fuel drafts and direct maintenance; the new financial approval enforcement must be implemented separately before pilot use. No new storage, database, routes or security bypasses in Phase A.

Backend learning sequence: tenant isolation and authorization, entity schema/relationships, API validation, private files and audit, state transitions and transactions, financial precision, notifications, end-to-end testing. Use synthetic fixtures only, never real private documents in GitHub. Existing January pilot target remains conditional.

## Phase B implementation

Operational command centre uses the loaded vehicle snapshot, status breakdown, availability share, attention records and current driver references. Status drill-down and quick actions connect to the existing modules; unknown statuses are explicitly counted and filterable. Financial approvals, document reviews, compliance renewals and messages remain not connected. No backend/API or database changes.

## Phase C implementation

Independent vehicle profile replaces the details modal. Existing assignment/unassignment and vehicle maintenance history remain connected. Documents offer a local selection interface only; additional vehicle specifications, historical assignment retrieval, fuel transactions, trips and GPS are explicitly unconnected. Vehicle records contain driver references only; Phase D will add explicit independent driver navigation. No backend changes.

## Phase D implementation

Connected approved-driver directory and independent profile sections; exact employee ID custody links in both directions. Account approval, vehicle reference and operational eligibility are distinct. Driver licence, personal document retrieval/review, messaging and history interfaces remain explicitly unconnected. Phase E adds shared document and communication workflows. No backend changes.

## Trip planning interface

Independent Trips navigation and local planning preview using current vehicle records and approved driver references. No persistent trip creation, dispatch, approval or eligibility is implied. Regression and responsive browser checks cover the new workspace. Trip lifecycle API and database work remain deferred.

Trip lifecycle UI: authorization, scheduling/dispatch, driver execution, completion, reconciliation and history sections identify responsible roles and required record fields. No backend transitions, persisted data or financial decisions are simulated. Browser checks exercise each section at all dashboard widths.

## Document management interface

Independent owner-scoped document directory with vehicle local preparation, sample expiry evaluation, driver-only review controls, and explicit unavailable states. Driver uploads remain reserved for the driver dashboard. No private files or review decisions are transmitted or persisted. Browser checks exercise owner switching and isolation.

## Communication centre

Independent driver and Finance channels, approved-driver references, contextual driver profile composer, local validated message preview, and unavailable inbox, delivery and history states. Finance routing is role-only until account lookup exists. No message transmission, persistent storage, document verification or financial approval is implied.

## Financial requests

Central Fleet Manager financial workspace reads existing fuel proposals without changing the fuel service, and prepares local maintenance, trip and other requests with exact RWF validation. Maintenance requests require a registered vehicle reference. Submission, approvals, payment and reconciliation remain unconnected. Backend enforcement and Finance dashboard are separate milestones.

## Maintenance financial authorization interface

Vehicle-scoped approval details and disabled authorized-work action, with direct handoff to the financial request form preselecting the exact vehicle. Existing maintenance recording, completion and readiness remain connected and explicitly labelled legacy; this is not server-side financial enforcement. Independent safety withdrawal and approved-work enforcement are mandatory before pilot use.

## Independent Driver workspace

Implemented `/driver` for Driver login responses and an explicit Express browser shell route. Workspace content requires a matching authenticated `/auth/me` role; no Fleet Manager directory or financial API is called. Own profile display, sample document preparation, inspection and report previews, and explicit unavailable assignment/trip/message services. No backend business endpoints or migrations changed. Browser tests verify role mismatch and all nine sections.

## Independent Finance workspace

Implemented `/finance-manager` browser shell and role-specific login destination, verified `/auth/me` role before workspace content, nine financial modules, sample decision and exact variance previews. Existing fuel API remains Fleet Manager-only; no unrestricted directory or private files retrieved, no real decisions or financial writes enabled. Browser tests cover all sections and mismatched roles. Shared breadcrumb labels now identify each workspace.

## CI acceptance and backend handoff

Both workflows retain their existing checks and now reject missing, skipped, cancelled or incomplete mandatory test summaries. Backend adds dependency audit and suite registration checks; browser tests cover anonymous and cross-role navigation. Real HTTP tests verify Driver and Finance cannot retrieve existing fleet or administration resources. Browser mocks do not constitute full-stack workflow verification.

Before pilot: agree tenant identity and isolation; enforce tenant-scoped queries and composite relationships; secure account administration and recovery; implement exact financial arithmetic and versioned approval transactions; implement separate safety withdrawal and approval-gated maintenance; add private document storage, authorization and audit; implement trips, inspections, incidents and communications; test real cross-role flows against disposable PostgreSQL and deployed staging; verify backup/restore and security gates. No claim of production readiness is made.

CI follow-up: initial upgraded run exposed the Node spec reporter format and legacy administrator denial returning HTTP 200 with success:false. Preserve rejection and use shared role middleware with HTTP 403; summary validator supports both reporters. No unauthorized data disclosure was demonstrated by this test.
