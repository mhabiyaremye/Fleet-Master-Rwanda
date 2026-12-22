# Shared frontend UI guide

**Foundation checkpoint:** 2026-12-01, commit dfbbc8b. This records implemented component contracts and outstanding validation work, not production readiness.

## Commit and branch hygiene

Use accurate Conventional Commit types: feat, fix, refactor, style, build, test, ci, docs and chore. Start focused branches from the integrated baseline; merge accepted exact-head PRs after required checks, independently verify master and remove safely merged branches. Do not delete unmerged work or weaken release gates.

## Responsive acceptance

One sign-in screen and one dedicated workspace per role. Preserve server-side role and organization authorization; presentation never grants access. Test continuous layouts with representative CSS viewport widths from 320px through 2560px, including portrait/landscape phones, tablets, 1157–1440px laptops and 1920–2560px desktops. Require visible controls, no document horizontal overflow, readable text, keyboard navigation, 44px touch targets, real data and unambiguous empty/error states. Test the tenant login and Administrator overview in disposable browser integration; legacy compatibility remains until separately authorized cutover.

Use prefixed Tailwind utilities (tw:) with existing semantic tokens. No global Preflight reset. Choose content-width grids rather than assuming the viewport width is available beside navigation.

## Feedback and recovery

Use an accessible Alert for persistent security warnings, load failures and uncertain writes. Use Feedback only for temporary user-facing messages (confirmed success: 10 seconds; ordinary sign-in failure: 12 seconds). The timer pauses while the region is hovered or focused or the document is hidden, and the message can be dismissed explicitly. Dismissing feedback never clears security markers, confirms a write or changes the underlying operation. Avoid raw server exception text and speculative success messages. Show an actionable recovery path when a load fails; no auto-dismiss for blocking failures.

## Brand and readability

Use the original Fleet Master Rwanda angular F and separate teal speed bar, reproduced as one responsive vector component for authentication and all role headers. Navy and light surfaces use the same geometry. Keep the product name as real text, not an image. Prefer a 16px metric label, 15px supporting copy, 16px login inputs and explicit content-width card reflow. No decorative slogan, placeholder metrics, or compressed action labels.

## Design system

The existing Fleet Manager palette is the basis of the application design system. Shared semantic variables are declared in frontend/src/shared/styles/tokens.css and imported once through index.css along with base.css. Existing fleet --fm-* names are compatibility aliases for shared --fmr-* values; responsive overrides remain feature-owned.

| Purpose | Token |
| --- | --- |
| Primary action | --fmr-color-primary |
| Primary hover | --fmr-color-primary-hover |
| Text and headings | --fmr-color-text, --fmr-color-heading |
| Muted text | --fmr-color-text-muted |
| Page and card surfaces | --fmr-color-background, --fmr-color-surface |
| Control border | --fmr-color-control-border |
| Feedback | --fmr-color-success, --fmr-color-warning, --fmr-color-danger and their background tokens |
| Control height | --fmr-control-height |
| Focus | --fmr-color-focus |

Use the spacing, radius and elevation scales rather than inventing values in every feature. Use explicit semantic variants, not nth-child rules to encode operational state. Contrast calculations must be supplemented by testing actual rendered controls on each background.

## Component contracts

All components are default exports under frontend/src/shared/components. Shared styles are imported by the component or its internal composition. Use className for feature-specific layout where necessary; avoid global overrides of native elements.

| Component | Primary props and responsibilities |
| --- | --- |
| Button | children, variant (primary, secondary, success, danger, outline, ghost), size (sm, md, lg), type (button by default), loading, loadingLabel, disabled. Native button attributes forwarded. |
| Input | label, id, hint, error, required, type (text by default), native input props. Intended for text-like fields, not checkbox/radio groups. |
| Select | Same field props; provide native option/optgroup children and a controlled or uncontrolled value. |
| Textarea | Same field props; rows defaults to 4. |
| FormField | Internal composition for labels, IDs, hint/error linkage and native controls; prefer Input, Select and Textarea in features. |
| Alert | children, variant (info, success, warning, error), title. Status or alert live-region semantics. |
| Card | children and optional layout class; noninteractive surface. |
| StatCard | label, value, detail, variant (neutral, info, success, warning, danger). Null/undefined shown as Not available; zero preserved. |
| StatusBadge | Visible status text as children and semantic variant (neutral, info, success, warning, danger). |
| EmptyState | title, description, optional action and decorative icon; only for genuinely empty results. |

Example:

```jsx
<Input
  label="Email address"
  name="email"
  type="email"
  autoComplete="email"
  required
  value={email}
  onChange={(event) => setEmail(event.target.value)}
  error={emailError}
/>

<Button type="submit" loading={saving} loadingLabel="Saving…">
  Save changes
</Button>
```

For asynchronous feedback, mount stable regions before the operation and update their children. Use separate persistent error and success regions rather than switching a single region's role during an update:

```jsx
<Alert variant="error">{errorMessage}</Alert>
<Alert variant="success">{successMessage}</Alert>
```

Expose safe, actionable messages. Do not display raw stack traces, secrets or infrastructure errors. React escapes ordinary text, but these components do not sanitize arbitrary HTML or replace secure input handling. Do not pass untrusted HTML through dangerouslySetInnerHTML.

## Integration rules

- Native form attributes improve usability; the backend still validates inputs, authenticates requests and authorizes protected operations.
- A loading button disables that native control. Callers still need a request guard to prevent duplicate submissions through other paths and must handle errors and cleanup.
- Give every form control an accessible name. Generated IDs link labels and descriptions; explicit IDs must be unique. Use fieldset/legend for related radio controls.
- Keep keyboard focus visible. Confirm focus and focus return when dialogs are introduced. Do not remove outlines without an accessible replacement.
- An empty list is not a loading or error state. Do not render a false zero or empty screen when data is unavailable.
- Keep API paths, role names, status values and data contracts intact during presentation-only changes. Do not infer business rules from visual variants.
- Inspect feature selector specificity when adopting a shared component, especially legacy auth and fleet rules. Remove old CSS only after verifying references and behavior.
- Test narrow and wide widths, zoomed text, keyboard-only navigation, reduced motion and forced colors. Test dynamic feedback with assistive technology.

## Regression testing

Run npm test --prefix frontend. Existing suites render actual JSX with Vite's SSR loader and React's renderToStaticMarkup; assertions cover rendered structure, native attributes, labels and state variants. Keep behavioral contracts stable without depending unnecessarily on incidental markup. CI also runs lint and production compilation.

The foundation has 37 defined rendering tests across six suites, with frontend and backend CI passing at dfbbc8b. No additional dependencies were introduced. Actual clicks, form submission, focus, browser validation, computed styling, live announcements and API workflows remain outside these tests.

## Integration and release status

FleetOverview already uses StatCard. Other primitives are available but not yet adopted throughout existing pages. Auth layouts, dashboard standardization, dialogs, loading/error state integration and browser-level testing remain follow-up work. Legacy fleet statistic-card rules remain pending safe cleanup. The current checkpoint has not been browser-validated or deployed as part of this work.

Before release, verify the exact final commit in independent CI and protected staging, confirm accessibility and responsive behavior, and record unresolved defects and rollback arrangements. Customer production readiness also requires the separate security, tenant isolation, privacy and recovery gates in the root README.

## Shared authenticated workspace shell (2026-12-01)

Use DashboardLayout under frontend/src/shared/layouts for authenticated workspaces. Pass title, role-specific navigation, busy (active write operation), and children. DashboardNavigation accepts items (id and label), active, onChange, disabled and an accessible label. It exposes the selected view using aria-current and disables navigation during a pending write. FleetNavigation adapts the existing fleet view names; administrator navigation uses the same shared primitive. The root App owns the copyright footer. LogoutButton uses the authenticated logout API and clears local session keys; do not add feature-specific token removal. Keep authorization in ProtectedRoute and backend middleware. Verify responsive widths, real keyboard focus and logout behavior in protected staging; markup tests alone do not establish accessibility or production readiness.

## Legacy fleet CSS cleanup (2026-12-01)

Removed rules targeting obsolete fleet navigation, status cards, assignment overlays, maintenance forms and fuel planning components after checking current JSX references. Kept generic compatibility rules, active vehicle-list selectors and responsive rules, and mixed selector lists when any selector may remain active. Preserve selector ordering during subsequent cleanup. Browser visual acceptance at narrow, tablet and desktop widths remains required; passing compilation does not prove equivalent computed styling.

## Image-free authentication and workspace motion (2026-12-01)

AuthLayout is shared by sign-in and registration, with a dark product panel, light form, and interactive example workflows for vehicles, drivers, maintenance and fuel budgeting. The workflow preview uses native buttons with aria-pressed and a live description; no live fleet records are exposed, nor are synthetic counts or GPS positions presented as real. The layout places the form before the explorer in DOM and mobile reading order. The finite entrance and step transitions respect prefers-reduced-motion. No autoplay, image or video network requests, external fonts, or animation dependencies are needed. The retired photo and its empty asset directory were removed; its provenance is preserved in [historical asset attribution](HISTORICAL_ASSET_ATTRIBUTION.md). Verify keyboard focus, preview selection, registration form, wrapping, motion and scroll behavior at 320, 390, 768, 1024 and 1440 CSS pixels in staging.

## Responsive workspace layout refinement (2026-12-01)

Both dashboards use the same sidebar and main-content shell. Navigation stays visible as a sticky section on wide screens and uses a compact two-column grid on small phones; long labels wrap rather than disappear. The active item has a muted color pair and an inset indicator. The employee profile and logout remain visible in the header. Main content is bounded on wide screens, while the sidebar is not constrained by the main-content maximum. Cards and status labels allow wrapping. Verify narrow screens, zoom, keyboard navigation, long employee names, selected navigation states, and scroll behavior in a real browser before acceptance. No permissions, routes, schema or business calculation changes accompany this layout update.

## Authentication icon and GPS roadmap preview

FormField accepts an optional decorative labelIcon from the shared Icon registry; preserve visible labels and native validation semantics. Login and registration use employee, ID, email and password icons. The public feature explorer includes planned live GPS tracking, with a planned marker and explicit unavailable disclosure. It does not acquire device location, expose coordinates, connect to a tracking service or claim that the GPS backend exists. Actual telemetry requires a separately authorized and tested integration.

## Browser responsive regression gate

Frontend CI now runs tests/browser/responsive.py after the production build using the hosted runner's Chrome and matching ChromeDriver, with no new npm dependencies. The script serves dist on loopback and uses synthetic read-only API responses. It checks public authentication views and existing admin/fleet navigation at phone, tablet and desktop CSS widths, form ordering, control dimensions, label icons, reduced motion, GPS disclosure, footer position and horizontal overflow. These are Chromium layout and interaction tests, not a substitute for visual review on physical iOS/Android devices, production backend authorization, or assistive-technology testing.

## Phone-first authentication composition

On widths up to 880 CSS pixels, only compact branding appears before the form. The product explorer is a user-controlled disclosure below the form; its desktop presentation remains expanded. At phone widths the form is edge-to-edge within consistent gutters rather than nested in a second card. Password assistance is also disclosed on demand and remains explicit about the unavailable reset service. Browser checks now enforce the introduction height, first form position, initial collapsed explorer, and first-screen sign-in button on portrait phones, in addition to overflow and interaction checks. No login, registration, session or authorization business logic is changed.

## Grouped fleet workspace navigation (2026-12-02)

FleetNavigation uses a single fleet-navigation.js registry for navigation groups and breadcrumb labels. Only the five connected views are registered. Operations, Fleet resources and Financial operations group them without claiming unimplemented capabilities. DashboardLayout's opt-in workspace navigation uses a collapsible desktop sidebar and a native modal drawer below 1024 CSS pixels. The drawer closes when a valid section is selected, supports Escape and restores focus. Existing administrator navigation is unchanged. Keep record ownership scoped to each entity; upcoming vehicle and driver profiles link via identifiers, never embed unrelated private documents. Browser coverage exercises drawer navigation, focus restoration, collapsed desktop layout and all prior modules.

## Operational command centre (2026-12-02)

FleetOverview consumes the latest validated vehicle snapshot only. Its pure fleet-overview.js model accounts for every status, distinguishes empty-fleet availability (not applicable) from zero available vehicles, and groups attention records without asserting future maintenance or historical utilization. Status drill-down clears the search and selects the corresponding vehicle filter, including unknown statuses. Attention and assignment rows open only the selected vehicle's existing detail view. Driver references are limited to assignment identity, not licence or private documents. Quick actions navigate to existing connected modules. Financial approvals, driver documents, compliance reminders and messaging have no fictitious counts or decisions. The frontend browser fixtures explicitly test status filtering, selected vehicle scope and quick actions.

## Independent vehicle profiles (Phase C)

VehicleManagementPanel displays one VehicleProfile keyed by selected vehicle ID instead of the old details dialog. A native modal remains only for assignment. The profile has Overview, Documents, Assignments, Maintenance, Fuel records, Trips and GPS tracking sections. Maintenance history uses the existing scoped GET and validation; the handoff preselects the same vehicle in the existing maintenance module. Driver references contain only identity and employee ID. Personal documents are not rendered. Documents are a local selection preview (PDF/JPEG/PNG, 10 MiB UX limit); no file is sent, stored persistently or treated as verified. Future private storage must validate files server-side and scope access by vehicle and tenant. Additional specifications, assignment history, fuel transactions, trips and GPS remain explicitly unconnected. Directory sorting is local, preserves the source snapshot and does not change records. Browser checks cover every profile section, selected-vehicle scope and maintenance handoff.

## Independent driver workspace (Phase D)

Drivers is a connected read-only directory using GET /vehicles/approved-employees. The response is reduced to employee ID, first and last names; duplicate IDs are rejected. Search by name or employee reference and filter by recorded vehicle custody. Approved accounts are not operational availability or eligibility. DriverProfile uses exact employee ID to show current vehicle references from the loaded fleet snapshot, and explicit links open the separate vehicle or driver profile. Unavailable driver references show a safe unavailable state; no fallback based on names or guessed identity. The profile includes Overview, Driving licence, Documents, Assignments, Trips, Messages and Incidents. Licence/identity records, document review, history, messaging and incident services remain unconnected. No private driver document is automatically included in the vehicle profile. Browser and selector tests verify scoping and cross-navigation. No new backend routes or dependencies.

## Cross-dashboard visual refinement — 2026-12-02

Use a dependable system font stack, 15px body text, 22px section and 17px subsection headings, consistent 44px control heights, and restrained color-based hover states with no moving controls. Driver/Finance native form and preview surfaces align with shared tokens. Browser regression compares computed root typography in all four role dashboards. This is the first refinement increment, not visual acceptance; review real staging screenshots and meaningful module content next. Account deletion requires separate dependency-aware authorization and tests.

Typography refinement: preserve public authentication font and document defaults after mobile composition regression. Workspace-local system font; 15px regular body (1.55 line height), 24px maximum dashboard title, 20px section headings and 16px card headings, semibold 600. Browser check compares computed section heading size and weight as well as root typography. Existing layout checks remain mandatory.

## Data density refinement

Shared KPI cards use compact metric-first layout and semantic icon accents. Administrator account lists use a native table with search, role filtering, sort, bounded 15-row client pagination and separate details dialog. Small screens use an explicitly focusable horizontal scrolling region, not viewport overflow. Existing API and permission rules unchanged. Server pagination and rejected account retrieval/deletion remain separate work. No new data inferred.

## Account lifecycle

Rejected accounts are retrievable by administrator only. Permanent deletion requires exact employee ID confirmation and expected eligible status (pending/rejected/deactivated); approved and administrator accounts cannot be deleted through this route. Row locking and database foreign keys block destructive deletion of dependent business records. Session rows cascade by existing schema; no business data is deliberately cascaded. This is legacy administrator functionality, not tenant-scoped authorization. Audit retention and future tenant-specific deletion policy remain pending.

## Fleet directories

Vehicle and approved driver lists reuse the native paginated data table, with a 15-row cap, status/custody filters, search and sorting. Existing independent profiles, assignment actions, and document ownership boundaries are retained. The driver table does not infer driving eligibility or availability. Pagination remains client-side. Mobile tables use contained horizontal scroll.

## Interaction consistency

Navigation selection changes color and border, not font weight or control size. Legacy button hover is pointer-only; touch filters restore their normal appearance outside active presses. Shared cards own KPI geometry instead of competing icon styles. Main workspace spacing and table focus-within feedback are standardized. Chromium dispatches a real pointer hover in all four dashboards and asserts changed background with unchanged dimensions, weight and transform. Visual acceptance remains separate.

## Maintenance history register

The management module and vehicle-specific read-only history share one chronological paginated table with service date, type, recorded cost, odometer, status and readiness confirmation. Long descriptions and completion dates are in a separate details dialog. Actionable maintenance records appear first; completion/readiness actions retain the existing maintenanceActions eligibility checks and handlers. No financial authorization or maintenance state machine change. Unknown/cancelled status is not interpreted as completed. Client pagination only.

## Fuel planning register

Fuel planning uses editable paginated vehicle rows and compact energy-category breakdown. Existing controlled values, full-fleet BigInt calculation and save payload remain outside the paginated table. Invalid entries on hidden pages block saving via existing global validity and a visible error. Saved proposals and vehicle items use independent paginated tables; submission to Finance remains disabled. No API change.

## Financial request register

Recorded fuel proposals use searchable, status-filtered, paginated tables. Metrics are derived exclusively from successfully loaded proposal records; draft value includes all draft proposals, not only the displayed page. Failed or loading retrieval suppresses stale totals and records. Local request preparation and vehicle handoff remain unchanged. The financial lifecycle is informational; approval, payment and actual expenditure are not inferred or enabled.

## Trip operations and driver expenses

Trip register is explicitly unavailable until persisted trip retrieval exists; no invented schedules or counts. The existing trip planner is preserved. Lifecycle details are compact. Driver expense preview supports accommodation, individual meals, fuel, parking/tolls, emergency and other expenses with a sample unverified trip reference, date, exact decimal amount and justification. No submission or assignment ownership is inferred. Future service must enforce organization, driver assignment, expense lifecycle, operational review, Finance authorization, evidence access and reconciliation. Development changes use a feature branch and PR checks before master promotion.

## Document and communication consolidation

Document owners use a searchable, paginated directory with explicit vehicle/driver selection. Existing owner-scoped upload preparation and review interfaces remain independent. No file records, verification status or expiry metrics are invented. Communication preparation retains existing recipient checks and disabled sending; topic choices include trip expense approvals and accommodation/meals. No invented inbox counts. Private evidence and conversation persistence remain backend work.

## Role-specific overview consolidation

Driver and Finance Manager overviews share a compact navigation action list rather than disconnected KPI cards. Driver overview exposes own-trip expense preparation, inspection, personal documents and incident reporting. Finance overview exposes budget categories, trip expenses, decisions, reconciliation and reporting. No new data fetching or authorization; inaccessible records are explicitly not retrieved. Real approvals, submissions and evidence access remain backend work.
