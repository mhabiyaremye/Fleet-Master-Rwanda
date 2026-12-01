# Dependency security remediation — December 1, 2026

Render staging built commit `759d9f04edacb24da804a7a788145dfabf425759` successfully, but its frontend installation reported three vulnerable package entries (one moderate, one high, one critical). Backend installation reported zero vulnerabilities. Passing regression tests had not established a fresh security audit.

## Verified findings

[Diagnostic audit](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/46654281657) reproduced three entries in the complete frontend graph and two in its runtime graph. Advisories: [cross-spawn](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), [React Router SSR denial of service](https://github.com/advisories/GHSA-2rq8-3rm6-2w8f), [prototype pollution](https://github.com/advisories/GHSA-qhgm-jj2j-75wj), [HTML attribute XSS](https://github.com/advisories/GHSA-mjj8-rxh9-q8f5). Advisory matches do not by themselves establish exploitability in this client-rendered application.

## Repair

[Isolated resolution job](https://github.com/mhabiyaremye/Fleet-Master-Rwanda/actions/runs/46654539220) ran npm audit fix --package-lock-only --ignore-scripts --no-fund, then complete and runtime audits; both reported zero vulnerabilities. The manifest stayed unchanged. Resolved versions: cross-spawn 7.0.6 → 7.1.2; react-router and react-router-dom 7.18.2 → 7.18.7; set-cookie-parser 2.7.2 → 2.7.3. Two type-only entries had metadata-only changes. No force upgrades or new direct dependencies.

Generated lockfile SHA-256 from isolated job: d103b8305a6e7657eb30f968e51716051cd196d212a740e65e2c922838dd356e.

The repair commit removes the temporary workflow and adds full and runtime npm audit gates to ordinary frontend CI. Moderate or higher advisories now fail the job. A fresh locked install, lint, tests and production build must also pass before deploying the repair. Backend and database schema are unchanged. This record does not establish deployment success or absence of vulnerabilities not covered by the registry.
