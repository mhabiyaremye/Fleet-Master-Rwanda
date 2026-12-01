# Repository cleanup — December 1, 2026

## Verified starting point

The local-photo commit `c1f5225ed9cc9edff7af9024df9fa6f6e08b6827` passed [Frontend CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/46652326487) and [Backend CI](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/46652326379).

The authentication photograph now resides in `frontend/src/assets/images/fleet-login.jpg` (164,723 bytes). Attribution and SHA-256 are documented beside the image. Vite bundles it as a same-origin asset; no third-party image fetch is required. The earlier rejected illustration, unused frontend template assets and one-time import workflow were removed in that commit.

## Legacy static prototype removal

Reviewed the active Vite entry point, Express static-serving configuration, both CI workflows, package scripts, setup documentation, old prototype files, and repository code-search results for their references. The legacy HTML pages linked to one another and used the old standalone CSS and browser scripts; they are not the supported application entry points. The old landing background reference was already broken.

Removed these 14 files from the active tree (total 10,046,472 bytes):

- `Css-styles/create-account.css`
- `Css-styles/forgot-password.css`
- `Landing-Images/chuttersnap-gts_Eh4g1lk-unsplash.jpg`
- `Landing-Images/leon-rohrwild-6UAmS5VUlNY-unsplash.jpg`
- `Landing-Images/louis-moncouyoux-mCYULf4fdWQ-unsplash.jpg`
- `dashboard/dashboard.html`
- `index.css`
- `index.html`
- `index.js`
- `pages/admin-page.html`
- `pages/create-account.html`
- `pages/forgot-password.html`
- `registration.js`
- `setup-admin-css.css`

These files remain accessible in the parent commit and Git history. No history rewrite, force push, database connection, migration or restore operation was performed.

## Preserved intentionally

- Active React frontend, Express backend, frontend and backend dependency lockfiles, CI, security configuration, tests, documentation and product copyright.
- All numbered authoritative database migrations, migration checksums and historical SQL outside that directory. Provenance must be reviewed separately before moving or deleting historical SQL.
- Root npm manifest and lockfile: currently redundant-looking, but retained pending a deployment runtime/package-resolution review. The actual Render service configuration is not accessible through the repository connector.
- Local working-copy files and databases on the developer's computers and hosted staging. This is a Git tree change only.

## Acceptance

The cleanup commit requires fresh frontend and backend CI before deployment. Confirm the rendered login photo loads from the application's origin, no image CDN is contacted, and the authentication/administrator/fleet screens remain usable on mobile and desktop. Do not treat historical artifact removal as a production-readiness certification.

## Subsequent image-free authentication revision

The photographic candidate described above was superseded by an image-free shared authentication layout. The JPEG, photo component and asset directory were removed from the active tree; the license and checksum record moved to [historical asset attribution](HISTORICAL_ASSET_ATTRIBUTION.md). Prior cleanup evidence is retained as a historical checkpoint, not the current UI description.
