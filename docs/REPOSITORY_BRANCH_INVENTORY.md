# REPO-01A — Complete ancestry inventory

## Current exact-tip inventory — 23 December 2026

Master: `4cf216f7e83ef1e559caff8df52593b4176c0c2f`. GitHub branches and all open PRs were inspected. This is a pre-governance-update snapshot; revalidate moved refs before later actions.

| Branch | Inspected tip | Ahead of master | Behind master | Disposition |
|---|---|---:|---:|---|
| `codespace-bookish-space-goldfish-v6v5wgxp7qpwhx7vv` | `3b7707cc334080066effc0acb9a6ebefafe2d22e` | 1 | 800 | No associated PR returned; explicit reconciliation hold |
| `dev/adm-06d2c4-atomic-session` | `ff0b8e5848bc5631d0bb02183a9228bf65d8d69c` | 17 | 0 | PR #129, Phase 1 active — retain |
| `docs/repo-01-governance` | `72b61492a9b08d8149bd93159d061a609f1517a6` | 12 | 29 | PR #123, Phase 0 draft — retain |
| `feat/admin-login-demo-consolidation` | `3d74fe0c5c323b0764f41bdab49951089c012e16` | 3 | 2 | PR #149, Phase 2 queued draft — retain |
| `feat/dbt-g3-04a-session-identity` | `456a58b0329af841204e0adc15b632e35772d144` | 6 | 318 | PR #91 closed unmerged; explicit reconciliation hold |
| `feat/hosted-admin-acceptance` | `a4256460e067c58640aa46060afca7f20a5dfb26` | 1 | 2 | PR #148, Phase 8 held draft — retain |
| `master` | `4cf216f7e83ef1e559caff8df52593b4176c0c2f` | 0 | 0 | Canonical; retain |

**Seven branches; four open PRs; zero eligible deletion candidates by ancestry.** The earlier 127-name inventory below is historical, not applicable to current cleanup. These are net inventory counts, not an assertion about the method or authorization of earlier deletion.

Neither old exception is proven equivalent: the Codespace branch contains two paths absent from master (`.vscode/settings.json`, `migrations/000_create_core_tables.sql`); the closed-unmerged G3-04A branch has three branch-only paths and two changed paths. No identical blobs for their respective changed paths exist elsewhere in the current master tree. Preserve both tips until an explicit semantic/evidence reconciliation and owner-approved disposition; never treat a similar feature name or closed PR as proof of merge.

PRs #148 and #149 have been converted back to draft without code changes to enforce the Phase 8 hold and Phase 2 queue. Keep #123 and #129 in draft pending the relevant review. No branch deleted, no new branch created, no repository setting changed. GitHub reports master as unprotected; full protection details could not be read (403). A read-only ruleset list returned no entries. Perform owner settings review separately.

## Historical exact-tip inventory — 15 December 2026

The following historical snapshot is retained solely for audit traceability.

Point-in-time review: 2026-12-15. Master `b5bf022a8ef3ea6cb64cd0c0eddbcd280c8f61ce`. All 118 originally identified merged-PR branch tips and four unmatched tips were independently compared to master with zero branch-only commits and tip equal to merge base. This is ancestry evidence only, not deletion approval or proof of branch protection/deployment dependencies. Revalidate every live tip and all open PR head/base references, repository rules, shared use and external deployment dependencies before deletion. No deletion performed. Current connector cannot delete refs.

127 current branch names reconciled: 122 candidates and five retains. Prior partial inventory remains in Git history.

## 122 candidates (zero branch-only commits at inspected tips)

| Branch | Exact inspected tip | Branch-only commits |
|---|---|---:|
| `architecture/cloud-database-per-tenant` | `8445c07c191028003f120c22141bc5c8ccd8aa99` | 0 |
| `chore/typescript-foundation` | `af5df51548b08452193476bee77e73b2fec7848f` | 0 |
| `dev/adm-02-dashboard-scroll-layout` | `dd3b32189eb4aba8a51b0ea02d2b7ccc7c4c1c8c` | 0 |
| `dev/adm-03-tenant-admin-overview` | `79a75a2a528552e86ec897fe47cfe50b95a68d93` | 0 |
| `dev/adm-04a-lifecycle-requirements` | `d83ad313687393028cff552349e4bddc0085a7da` | 0 |
| `dev/adm-04b-lifecycle-api-dashboard` | `a3cd813053306a3d0ec8ccb9ea84b88734c15cc0` | 0 |
| `dev/adm-05a-restricted-audit-reader` | `b000c17143711312cdbc5f6fc988d63b7ec20f2c` | 0 |
| `dev/adm-05b-employee-history` | `81b9e8112fe5946192ea30b40568462606709ce0` | 0 |
| `dev/adm-06a-shared-auth-admission` | `daa19bbc93228c9b2469868b9b30eb6c8be316b2` | 0 |
| `dev/adm-06b-opaque-session-acceptance` | `3da2af036fcd025a4c47591de9b248534f4a8452` | 0 |
| `dev/adm-06c-password-recovery` | `e3d3b765eb8f4e73d59b35f69e50cac740c999a8` | 0 |
| `dev/adm-06d-step-up-foundation` | `4c71ace9331e22a34da17c8c0ce72bc268c315a8` | 0 |
| `dev/adm-06d2a-security-invalidation` | `bbeb5079ed10eaa1d30f22165c18067f09978546` | 0 |
| `dev/adm-06d2b0-dependency-qualification` | `ffce7266c03e24c7848a340a7bbb9689cbb48bcc` | 0 |
| `dev/auth-atomic-rotation` | `485376840a4d6107f1cf00f4cf6ad08d65a1f83a` | 0 |
| `dev/auth-brand-panel` | `362028bb8a1fbbf6ead07e68855679fb769df729` | 0 |
| `dev/auth-cookie-csrf-primitives` | `6275c6baab5e482043175c19dcaa6a2d8fa6c73a` | 0 |
| `dev/auth-credential-kind-isolation` | `383146b45bca1c440355b7bd15d48a3b81fcb84d` | 0 |
| `dev/auth-http-adapter` | `87d7e706cf17405852e9e3d5f4547ce8586123b0` | 0 |
| `dev/auth-in-memory-session` | `165a6c748bf6c4ed5b468153526e1d0533f9973e` | 0 |
| `dev/auth-legacy-profile-boundary` | `ec069e5c0a1ddf6f3232561c8d273530328c27bf` | 0 |
| `dev/auth-login-registration-controller` | `460f45e06ef13a5dcc30dd05aa7351813e95cd32` | 0 |
| `dev/auth-mobile-polish` | `02040beda5698a58ed871dd9d998556ae2cc6c5a` | 0 |
| `dev/auth-opaque-session-repository` | `e2b53c5732518b70f200155fa81f005f5f4c138d` | 0 |
| `dev/auth-opaque-tenant-transaction` | `be9f6eadc820915faf093130e8b2365c93afa481` | 0 |
| `dev/auth-protected-request-boundary` | `fe6f604ac4785e4ef97498cd9c4be587aa9c32f6` | 0 |
| `dev/auth-read-only-operational-role` | `a36f497baf01ec8f43470243fa94f81ef703010c` | 0 |
| `dev/auth-registration-boundary` | `b682040f9445d3745c26ec60bbc82fdc45321084` | 0 |
| `dev/auth-same-origin-client` | `aa79ec8c5a193b789c7bc2aa002aea1ef472f644` | 0 |
| `dev/auth-session-credential` | `316219df53ceed01df7cba9318121e6d08cc2fc9` | 0 |
| `dev/auth-session-schema` | `4f054d414090edcd320e8b6d263a589837d9f8a1` | 0 |
| `dev/auth-stale-cookie-recovery` | `f7a354f5544f13981a507fe4d6cad812472d56f3` | 0 |
| `dev/authorized-maintenance` | `c6af9a2e09f69cc9986a1e1eb03beeba63b61e8f` | 0 |
| `dev/codespaces` | `b948c87f55caa3737bd775f3e81bc9f2c8a2398d` | 0 |
| `dev/dbt-g3-04a-session-identity` | `47fd3589ba17ecff51065bd5ee37df725ff5ed08` | 0 |
| `dev/dbt-g3-04a2-action-boundary` | `90d904c9f5607ace3fa14583152f560d17173f85` | 0 |
| `dev/dbt-g3-04a3-bounded-observation` | `c28f917373c28cec1e4f60a72c201ab460fda1da` | 0 |
| `dev/dbt-g3-04b1-operation-identity` | `b7dc5198b4af06797b240b56880a8b5cab77e604` | 0 |
| `dev/dbt-g3-04b2-lifecycle-faults` | `1a0699400bfbc1714677cd787233b74349f09deb` | 0 |
| `dev/dbt-g3-04b3-reconciliation` | `a08c9232c3b8b127dea6f0cd67c50e7bf79fb230` | 0 |
| `dev/dbt-g3-04b4-quarantine` | `a6c01d1c516825efe013733f50554b049bf7b25b` | 0 |
| `dev/dbt-g3-04b5-feasibility` | `14c38017d3f2babef6bc4a33ec3cce3eaa7c21e1` | 0 |
| `dev/documents-communications` | `aba76ee58dadd8559b0302004220ff8798222f4c` | 0 |
| `dev/dor-01-ownership-design` | `2c8b7e45ff1188b3f56ba3f7e4f31eafc3f36e56` | 0 |
| `dev/dor-02-schema-constraints` | `7411827f9fdcaceb8b744e3c1b717b8ed9f85261` | 0 |
| `dev/dor-03-atomic-acquisition` | `3218964a51cb0489e964f65309c8d257b48dc849` | 0 |
| `dev/engineering-master-plan` | `af038f1866b2d3facbcc2006153257fc2dbdff22` | 0 |
| `dev/fuel-budget-approval` | `6df363f0393968c23e3af7771477b4bf8ef2640b` | 0 |
| `dev/maintenance-completion` | `8998295f2ab74397867511793103117227ccdf59` | 0 |
| `dev/maintenance-reconciliation` | `bca827fb23ba95ef925909ae27081899c8966559` | 0 |
| `dev/organization-context` | `1729a965a96ac0d87f742a238ccd259ca64d78cf` | 0 |
| `dev/organization-sessions` | `53cb5db4cbc2d7566d1407ccdf73f717e90727d1` | 0 |
| `dev/product-01-employee-directory` | `94abe6ade616d1f4d5063b85e1b2dfdb9d367215` | 0 |
| `dev/product-02-employee-details` | `2e44a1899e6030f7f26753daa94a63cada6cac6f` | 0 |
| `dev/product-03a-membership-decision-contract` | `6481639f8934b6ab82d3e20d04277f284eb07164` | 0 |
| `dev/product-03b-atomic-membership-decision` | `7212e9bd2a868c3f4e833e1f60028361f4c7777a` | 0 |
| `dev/product-03c-membership-mutation-interface` | `564fc3888254375309892ec2b196e6cbb8e48439` | 0 |
| `dev/product-03d-membership-http-ui` | `e59d38ce6287f708ef0215b780da2b93e71288a3` | 0 |
| `dev/role-workspaces` | `c0e3f19684d7ee6efff97625e0433175451567d2` | 0 |
| `dev/security-release-gates` | `8729897ce5d81d15df1f5fee78b122cad57dea06` | 0 |
| `dev/tenant-assignments` | `80a7b0ac909850f25416756db7adf3ceea232ad1` | 0 |
| `dev/tenant-communications` | `15703b0c554dd7eff8905718bb3d90b27ad59b2c` | 0 |
| `dev/tenant-document-integration` | `0b677697769be0e1f10c42c40c39ded08b2af340` | 0 |
| `dev/tenant-employees` | `5369c94e4de5e4775e045624528dda9e6beae5d0` | 0 |
| `dev/tenant-financial-requests` | `26ef79932a38a56ebafef0573781e653733d2f24` | 0 |
| `dev/tenant-fuel-drafts` | `a39f22f4842c3cf84a3722a77278395851788f83` | 0 |
| `dev/tenant-independent-runtime` | `2c7f6bd4d0fe2922423e4821c7af8f48bc492097` | 0 |
| `dev/tenant-maintenance-fuel-integration` | `e6fb8575a7bddc100bfc90a193d4009ddc0658f9` | 0 |
| `dev/tenant-maintenance-safety` | `41cdfdd9c90634db1f09cce9fb94149c9cbac1b8` | 0 |
| `dev/tenant-transactions` | `576d090f17d3ffd59d3b2082fa24ea43c06cfefa` | 0 |
| `dev/tenant-trip-planning` | `e356804e4062bf63aea8fc823d7b1724cc5cb4f4` | 0 |
| `dev/tenant-vehicles` | `b2a2af2b5abd7602bdb09b66b0d4a5042ec81282` | 0 |
| `dev/trip-operations` | `3c6f941118bc88a0eca9b3ad8dbf091c221b9128` | 0 |
| `docs/a2-authentication-audit` | `58b13a43cdf6eb22b2de92baed0b2cf3e759669a` | 0 |
| `docs/a3-authentication-contract` | `a72715775a4d72d06d24c278178b6a1f7c4e0716` | 0 |
| `docs/auth-consumer-inventory` | `e7b0f8882b9a54294d6b77b678a4a8ebb358d0b9` | 0 |
| `docs/dbt-01-architecture-inventory` | `7dcde8f1a1c31405b055c4e0008a0840f4ad7e56` | 0 |
| `docs/dbt-b09-checkpoint-g3-04-design` | `b72087184f6ba16145c3cc51f5703cfd16bb71b4` | 0 |
| `docs/dbt-g3-01-credential-design` | `2ef3500d64119f71026398651a7e0d4bfe87131a` | 0 |
| `docs/dbt-group-2-closure` | `83fad440f576200333b58cbfbf6821c398d2d3ae` | 0 |
| `docs/engineering-handbook-v1` | `12684bd2d187f861802f2a62fd33b902842fd46b` | 0 |
| `docs/repository-foundation` | `f3fef4ebec44d684d7f1e1d87eace8e672c676f4` | 0 |
| `feat/admin-account-overview` | `fcfa68c1d7ddd1b6cc5a4a4846e086542acdc053` | 0 |
| `feat/dbt-02a-trusted-tenant-routing` | `60c0daaffc77f91339d4a745a418c4e9facf0510` | 0 |
| `feat/dbt-02b-bounded-pool-manager` | `9d18022b4fc01210405d1c22e49184c48878ab8c` | 0 |
| `feat/dbt-02c-transaction-contract` | `1bf2a1a3461ba5ffdf9e3410696e127ad45a850b` | 0 |
| `feat/dbt-03a-postgres-isolation` | `dd90ec6939613c961ff5740807fb6cf7425c8ceb` | 0 |
| `feat/dbt-03b1-postgres-adapter` | `115f3f4ff892931af3bacec652e432e138b609b0` | 0 |
| `feat/dbt-03b2a-local-revocation` | `6331a26f27794aa0a4182fd29a804770e751e6ea` | 0 |
| `feat/dbt-03b2a-pool-lifecycle` | `2906de3fc274fc65196e6aee4fddbe36e635337b` | 0 |
| `feat/dbt-03b2b-active-leases` | `8750267528a3ff369802c4cce22a2619074844f3` | 0 |
| `feat/dbt-03b2b-bounded-drain` | `5dea82506bbb50cbda268a9329ef90906af34ad2` | 0 |
| `feat/dbt-03b2b-caller-cancellation` | `04d09471b91e08e63d9a7e9b609044dce39fee3e` | 0 |
| `feat/dbt-03b2b-logical-rotation` | `526c1b461d57c0b44dbca9ff41d0669771addc43` | 0 |
| `feat/dbt-03b2b-role-quota` | `d63ca7c681f5c47ea3c2fead34385953a91b361b` | 0 |
| `feat/dbt-g2-01-generation-boundaries` | `ec473dc9fe8e95ec72328db78b288626a262daec` | 0 |
| `feat/dbt-g2-02-registry-admission` | `7ce2d5009ed3818d5fb038bfeff6a5ae16978ff4` | 0 |
| `feat/dbt-g2-03ab-replica-restart` | `8df28e43916f31a21444a98550e2103023cff676` | 0 |
| `feat/dbt-g2-03c1-persistent-registry` | `b2ee844302cdfa1d77f02b0ee6c56d020f83180a` | 0 |
| `feat/dbt-g2-03c2-persistent-reader` | `88be134a31ffcd72a783dcc19268fd90bfc32e92` | 0 |
| `feat/dbt-g2-03d1-recovery-authority` | `0441df089d75e6ea54ed600b94eba93ac5a2e4bf` | 0 |
| `feat/dbt-g2-03d2-physical-recovery` | `30bc85a17260c7138d4e518e34b8cb50fa86b815` | 0 |
| `feat/dbt-g3-01a-replacement-validation` | `ae7c0bcc79609bf16b4968c80c682ac488869925` | 0 |
| `feat/dbt-g3-01b1-durable-intent` | `917a8b7942db49300fa80c3a5e1cc759eb91f930` | 0 |
| `feat/dbt-g3-01b2a-witness-publication` | `3e04fa2c6e547a952b6bc2ab416dbcf4bb6fd576` | 0 |
| `feat/dbt-g3-01b2b-primary-reconciliation` | `c0f558817dbed1ee7e54ea1e8001e8dc8b2c21a6` | 0 |
| `feat/dbt-g3-02-synthetic-withdrawal` | `60560cd19863661f6c48eea45303dc7f757f4e33` | 0 |
| `feat/dbt-g3-03a-durable-outcome` | `3bb674f08ea6103d207240412e9e60aa72e97bfc` | 0 |
| `feat/dbt-g3-03a-durable-outcomes` | `9094a387aba6ea3131426dbe5e639368a823a95e` | 0 |
| `feat/dbt-g3-03b-runner-outcomes` | `cfebc1b0399a44263f4e623012fa2582b14dd738` | 0 |
| `feat/shared-ui-foundations` | `5d3de92075bf13f179742513b165e4403583776b` | 0 |
| `feat/typed-account-contracts` | `0ed5f27f2261767139555c106728131451694a6b` | 0 |
| `fix/acc-01-account-lifecycle` | `a79a8750a2bff769bfcdc65c9f8dadfaf2154d01` | 0 |
| `fix/admin-account-action-arrangement` | `f6383b6574b143f0350ad4a52f8db11b0f5b3fb7` | 0 |
| `fix/admin-atomic-account-transitions` | `77c37d1f091717b1c90e5ab9d4eae4a19c15cef0` | 0 |
| `fix/dashboard-action-breakpoint-1157` | `c6a5a1ffdad6e5150a018e714863a025b8fde571` | 0 |
| `fix/dashboard-compact-visual-density` | `c405c443634e76903935f1ec170e21cd70086049` | 0 |
| `fix/dashboard-design-system-reflow` | `76fd3ed2f8c58761bd3dfe17ee533a695fddb29e` | 0 |
| `fix/responsive-record-registers` | `70887dbbc9256544eaab9e62276546efee739720` | 0 |
| `fix/shared-dashboard-responsive-layout` | `5a2d722d6e96aecd8c91ab0e79ee2bb0471314cf` | 0 |
| `test/dbt-b09-final-acceptance` | `c4e0369165f45b79634d4bd2231bbb3da68b5ca3` | 0 |
| `test/tenant-dashboard-responsiveness` | `dc62d5f85c78533f310e3e70abfca0285b05e182` | 0 |

## Retain

| Branch | Reason |
|---|---|
| `master` | Canonical branch |
| `dev/adm-06d2b1-dependency-adoption` | Active PR #122 |
| `docs/repo-01-governance` | Active PR #123 |
| `feat/dbt-g3-04a-session-identity` | Six unique commits at previously inspected tip `456a58b0329af841204e0adc15b632e35772d144` |
| `codespace-bookish-space-goldfish-v6v5wgxp7qpwhx7vv` | One unique commit at previously inspected tip `3b7707cc334080066effc0acb9a6ebefafe2d22e` |

Do not delete the retained branches. A merged PR, old age or similar name is not sufficient reason for removal. No new feature work, hosted deployment or B5 activation authorized.
