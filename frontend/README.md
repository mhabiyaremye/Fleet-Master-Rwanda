# Fleet Master Rwanda — Frontend

React 19, Vite 8 and React Router power the browser interface. Use Node.js 24.x and the committed npm lockfile. This is a development and protected staging application, not an approved production release.

Read the [repository README](../README.md) for backend setup, database safety, environment configuration and the controlled staging release process.

## Local development

From the repository root:

```sh
npm ci --include=dev --prefix frontend
npm run dev --prefix frontend
```

Start the backend separately using an authorized local database. Do not use staging or disposable integration-test databases for everyday development data. Vite proxies configured API paths to the local backend at port 3000. The deployed frontend uses same-origin API requests by default. Never place credentials in VITE_ environment variables.

## Structure

```text
src/
  features/
    administration/
    auth/
    fleet/
  routes/
  services/
  shared/
    components/
    styles/
  App.jsx
  main.jsx
  index.css
tests/
```

Features own state, workflow rules and API calls. Shared components are presentation primitives, not an alternative authorization or validation layer. Client-side route checks do not replace server-side authorization.

## UI development conventions

- Import shared components from their individual modules rather than copying markup.
- Use the shared design tokens from src/shared/styles/tokens.css. index.css imports tokens and document defaults once. Keep feature layout styles scoped to the relevant feature.
- Prefer native accessible controls, visible labels, explicit submit buttons, descriptive actions and correct semantic feedback.
- Keep data fetching and request state with feature logic. Loading, error, empty and successful responses are distinct states.
- Do not add dependencies without checking necessity, compatibility, locked resolution and security.
- Follow the [shared UI guide](../docs/FRONTEND_UI_GUIDE.md) for component APIs, accessibility and integration expectations.

## Verification

From the repository root:

```sh
npm run lint --prefix frontend
npm test --prefix frontend
npm run build --prefix frontend
npm audit --prefix frontend
```

The test command uses node:test, React renderToStaticMarkup and Vite's SSR module loader. It validates rendered markup contracts without additional test packages or the backend. GitHub Actions performs locked dependency installation, lint, tests and production build.

At the 2026-12-01 foundation checkpoint dfbbc8b, the frontend workflow passed with 37 defined rendering tests. These are not browser interaction, computed-style, full accessibility or end-to-end tests. Use protected staging and authorized test accounts to verify keyboard navigation, focus, responsive layouts, error recovery and actual workflows before release. See [frontend CI](../.github/workflows/frontend-ci.yml).

## Deployment

The December 1, 2026 candidate and browser acceptance checklist are recorded in [the staging release record](../docs/STAGING_RELEASE_2026-12-01.md). The candidate passed 108 frontend and 178 backend regression tests; live acceptance remains outstanding.


Do not deploy an unverified commit. Follow the root README release procedure, confirm the exact deployed SHA and readiness endpoint, and preserve a known-good rollback commit. Do not expose customer data, staging access credentials or session tokens in screenshots, console logs or test fixtures.

## Image-free authentication and local assets

Sign-in and registration share AuthLayout and a user-controlled product workflow preview. Their visuals are CSS and local inline icons, not photographs, videos or remote fonts. The retired image provenance is recorded in [historical asset attribution](../docs/HISTORICAL_ASSET_ATTRIBUTION.md). Add an asset directory only when needed; bundle required assets locally, document licenses, and remove superseded files and references. Do not hotlink third-party runtime assets.
