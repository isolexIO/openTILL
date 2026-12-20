# Public source publication

Updated December 19, 2026. The machine-readable omission record is [source-publication.json](../source-publication.json).

This is a curated source snapshot for the public `isolexIO/openTILL` repository. It is source-visible proprietary material under [LICENSE](../LICENSE), with the exceptions in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). GitHub viewing/forking rights remain available; public visibility does not prevent downloading or supply general reuse and deployment permission.

The snapshot is separate from the hosted openTILL deployment. Publishing it does not deploy changes, activate payment channels, transfer merchant accounts or grant access to provider dashboards. Historical migration and acceptance documents are evidence of work at their stated dates, not a current all-integrations-ready certification.

## Excluded components and effects

| Exclusion | Effect on this repository copy |
| --- | --- |
| Environment secrets, provider credentials, private signing material and deployment-only configuration | Authentication and provider integrations need separately provisioned configuration. No production access is conveyed. |
| Databases, private records, uploads, runtime state and operational backups | No live customers, merchants, balances, purchases, entitlements or reconciliation history are supplied. |
| Private operational runbooks and the private Super Admin manual | The public copy does not contain the production operations manual. A non-sensitive placeholder may occupy its legacy module path. The public guide remains available. |
| `server/services/social-scheduler/` implementation payload | The upstream license grants marketplace review use, not a general redistribution grant. The JS adapter/authorization routes may remain for inspection, but the Python implementation and hosted package are not included. Scheduler calls are unavailable without a separately authorized installation. |
| Manufacturer photographs under `public/devices/catalog/` and `public/devices/north/` | Product records/provenance can remain, but local photo requests may be missing. Source URLs and recorded hashes are not proof of redistribution rights. Supply appropriately licensed images before using those listings in an authorized deployment. |
| External CRM implementation used by optional lead mining | Configure `OPENTILL_CRM_ROOT` only for a separately authorized local CRM installation containing `mobile-app/Mining.php`. The PHP worker exits unavailable when the directory or implementation is missing. |
| Private templates and production domain/application association files | Features requiring separately supplied templates remain unavailable; domain association needs independent deployment setup. |
| APKs, Android signing files, compiled builds, caches, installed dependencies and deployment archives | This is not a reproducible Android release package or server backup. Build permitted components from source under their applicable terms. |

The Chip mint runtime publishes only `runtime/chip-mint/package.json` and its lockfile. Its installed packages are excluded. `server/chip-chain.js` resolves those dependencies relative to the runtime manifest, so no private host path is required; a root-only `npm ci` is insufficient. This path change does not change NFT ownership, minting authorization, payment calculation or wallet approval requirements. Runtime installation itself submits no wallet transaction.

The intentionally retained `vendor/opentill-bigint-buffer-safe-1.0.0.tgz` is a required MIT-licensed local dependency, not a deployment backup. Removing it without deliberately changing and reviewing the dependency/lockfile breaks `npm ci`.

Omitting the Python Scheduler payload does not remove its first-party JS imports or prevent the core API module from loading. Its subprocess path is resolved at invocation, where an unavailable worker produces an error. The background worker catches unavailable workspaces; this is not an operational Scheduler installation. Do not list the excluded package as working in a fresh installation.

`server/tests/terminal-catalog.test.mjs` retains provenance and catalog-policy checks. Its separate image-byte test explicitly skips the excluded photographs when the public-snapshot manifest declares their omission; that skip is not an image verification pass. First-party authorization and catalog-policy tests remain distinct from private-asset checks. Python Scheduler tests also require the omitted implementation. Record excluded prerequisites explicitly rather than reporting these checks as passed.

## Authorized local setup

This section describes technical setup for operators who have separate permission to run the proprietary software. It does not expand the source-inspection license.

1. Use an isolated checkout, a compatible Node.js/npm installation and a dedicated MySQL database with JSON/InnoDB support. The `.nvmrc` pins Node 24.23.0; `package.json` permits >=22.20.0 <23 or >=24.12.0 <25. Verify installation warnings for your platform.
2. Run `npm ci --ignore-scripts` from the repository root, then `npm ci --prefix runtime/chip-mint --ignore-scripts` to install the separate locked Metaplex/Umi runtime before backend tests or API startup. The committed `.npmrc` enables `legacy-peer-deps=true`: without this compatibility mode, the optional React Native peer dependency chain attempts to combine React 19 with the web app's React 18 and a clean install fails. Preserve the lockfile and this setting together. No dependency versions were upgraded for this publication, and this workaround does not certify a React Native application. Review any necessary dependency lifecycle hooks separately before executing them. Keep the local BigInt package tarball; do not substitute unrelated dependency versions to silence warnings.
3. Create a private `.env` for this local instance. The repository does not provide usable secrets. Set at least the database connection and a newly generated authentication secret. Use unique local credentials and keep provider secrets unset unless an explicitly authorized test requires them.
4. Build the frontend with `npm run build`, then start the API from the repository root with `npm start`. The API defaults to port 3006, serves an available `dist/` build and mounts `/api` routes. The API listens on loopback (127.0.0.1).
5. Check `/api/health` on your local instance. A healthy MySQL response proves only API/database connectivity. Complete separate authentication, isolation, wallet, payment, webhook and hardware checks for the functions being evaluated.

Core environment names read by this source:

| Variable | Purpose |
| --- | --- |
| `MYSQL_HOST`, `MYSQL_PORT` | Database host and port; defaults are `127.0.0.1` and `3306` |
| `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD` | A dedicated local database and its private credentials |
| `JWT_SECRET` | Unique random signing secret of at least 32 characters; never a `VITE_` variable |
| `PORT` | API listening port; defaults to `3006` |
| `CORS_ORIGIN` | Explicit allowed browser origins for this environment; set it deliberately rather than relying on an empty value |
| `UPLOAD_DIR` | Writable deployment-specific upload storage, outside public static assets |
| `OPENTILL_CRM_ROOT` | Optional authorized local CRM directory used by the PHP lead-mining worker; must contain `mobile-app/Mining.php` |

The server initializes and alters tables at startup and starts reconciliation, scheduling and other workers. Do not point a development checkout at the production database, production wallets or a copied live environment. A database user needs the schema permissions required by the initializers; review those changes against a disposable database before an authorized deployment.

For interface-only development, `npm run dev -- --host 127.0.0.1` starts Vite. The API client accepts `VITE_API_URL`, but some flows use same-origin `/api` requests and fixed deployment callback URLs. Vite by itself is not a complete backend or a provider onboarding environment. Prefer a reviewed same-origin staging arrangement for end-to-end work; configure provider callbacks and origin allowlists for that environment before testing.

`npm run create-admin` is a privileged database-writing tool. It creates an active Super Admin account and takes a password argument. Use a controlled local environment and avoid exposing real passwords in shell history, process listings or shared logs. There is no default administrator account in this snapshot.

## Deployment-only setup

`start.cjs` now resolves its working directory and `.env` relative to its own location in this publication copy. `npm start` invokes `server/index.js` directly; the supervisor wrapper additionally handles the optional local AI supervisor when configured. Relocatable paths do not supply a production environment. A separate authorized deployment still needs its own service user, supervisor, filesystem paths, HTTPS/reverse proxy, origin policy, private storage permissions, backup/restore procedures and monitoring setup.

Lead mining requires PHP CLI and the external CRM implementation identified by `OPENTILL_CRM_ROOT`. Publishing the adapter does not supply a CRM license, API access, CRM data or a functioning mining backend. The worker checks the explicit directory and required file before loading it; keep it unavailable until that authorized dependency is installed.

Each external integration needs independent account provisioning and validation. A public repository cannot supply merchant underwriting, processor certification, wallet approvals, funded vaults, terminal provisioning or a commercial API agreement. Test mode and production mode are separate; no route, product listing, saved platform-fee snapshot or successful build is proof of live settlement readiness. Review actual account pricing and provider terms rather than treating bundled snapshots as a live pricing feed.

Provider bindings are deliberately unconfigured in this snapshot:

- North agency routing requires a valid, explicitly set `NORTH_MAIN_AGENT_ID` and a matching `north_agent_program` record. No agency is seeded when that setting is absent. Existing North-linked ambassador approval, editing and AppSubmit assignment flows require this configuration and fail closed until it is supplied. A North agent number does not grant API access or underwriting approval.
- The privileged North sandbox demo additionally requires `NORTH_DEMO_BINDING_ENABLED=true`, valid `NORTH_DEMO_CHECKOUT_ID` and `NORTH_DEMO_PROFILE_ID`, and the existing private configuration and credentials files. Those exact identities must match the configuration, and the provider's sandbox proof remains mandatory. Leaving the bindings unset disables this test integration.
- The Social Scheduler adapter requires `SOCIAL_SCHEDULER_BINDING_ENABLED=true` and the operator-reviewed `SOCIAL_SCHEDULER_CHIP_ID`, `SOCIAL_SCHEDULER_SUBMISSION_ID`, `SOCIAL_SCHEDULER_BUILDER_ID` and `SOCIAL_SCHEDULER_PACKAGE_SHA256`. All must validate together at startup. These settings do not supply permission to redistribute the omitted implementation or bypass merchant entitlement and runtime checks.
- `server/config/stripe-platform-pricing.json` contains a disabled, empty snapshot. Displaying reviewed platform pricing requires a separately verified snapshot for the operator's own Stripe platform; the server still verifies that the configured live key belongs to that exact account. No original account ID, commercial fee schedule or verification timestamp is provided.

Synthetic provider identifiers under `server/tests/` are isolated test fixtures, not usable account settings. Account-specific maintenance probes and wallet-enrollment scripts have been omitted. None of these publication changes modify the hosted production deployment.

Do not bypass merchant ownership, Chip entitlement, staff PINs, wallet confirmation, webhook verification or reconciliation checks to make an unconfigured deployment appear functional. Existing payment records and uncertain attempts must be reconciled through their original workflows.

## Documentation and validation

### December 19 changes

The [User Guide](opentill-user-guide.md) covers separate gateway commission terms, reviewed lead contacts, platform checkout and support renewals, reader purchases and public file sharing. The web guide and Markdown download use the same text.

Optional public IPFS storage requires a separately installed Kubo runtime. Private records and ordinary uploads stay outside this library. The source snapshot includes no node data or credentials.

The SQL review references match the source files distributed here. Removing deployment-specific configuration changes the positions of some reviewed statements. The checks still require exact statement and file hashes.

### December 17 changes

The [updated guide](opentill-user-guide.md) covers the country flag row, direct sub-ambassador recruitment, eligible referral volume, paid Chip commissions and Solana Pay fees. The [Terms of Service](https://main.opentill.io/TermsOfService) explain the optional customer fee. Built-in role agreements advance to version 4. The update preserves earlier acceptances and separately published custom agreements.

Solana Pay fees default to off. When enabled, a compatible wallet must approve a transaction that pays both the merchant and the platform in the quoted asset. The checkout tests use simulated wallet and blockchain responses. Publishing this snapshot does not enable fees or establish that a payment service is available in a particular country.

### Earlier validation

The December 10, 2026 publication copy was validated with Node 24.23.0:
locked root and Chip runtime installs completed with dependency lifecycle
scripts disabled; server syntax checks covered 510 files; the frontend build
passed; and the combined automated suite recorded 1,899 passed, zero failed
and 10 skipped tests. Eight skips require MySQL integration infrastructure,
one requires directory-link support unavailable in the Windows sandbox, and
one requires the separately licensed product photos. The build retains its
large-chunk warning. These local checks did not execute live payments, submit
merchant applications or validate provider/hardware production readiness.

The hosted-platform public guide is synchronized between `docs/opentill-user-guide.md` and `public/opentill-user-guide.md`; its dated availability statements must be read together with the exclusions above. Follow [AGENTS.md](../AGENTS.md) when an authorized feature change affects user instructions. Private operational material belongs in the appropriate restricted deployment documentation, not in a public guide.

Useful local checks include `npm run check:syntax`, `node --test server/tests/user-guide.test.mjs`, `npm run build` and selected workflow tests after reading their prerequisites. `npm run test:security` is a broad suite; do not infer that every included script is database-free, network-free or suitable for an arbitrary environment. `npm run audit:migration` discovers routes statically and does not certify their runtime authorization or availability.

Before redistributing an authorized build, inventory its exact third-party components and ship the required licenses/notices. Before deploying, validate the actual environment and preserve an auditable rollback path. Publication of this source copy alone completes neither process.
