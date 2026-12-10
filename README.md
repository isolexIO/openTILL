# openTILL

openTILL brings merchant point of sale, customer tools, an SMPF wallet, feature Chips, ambassador workflows and builder integrations into one platform.

This repository publishes a **source-visible, proprietary snapshot** for inspection. It is **not an open-source release**, a production backup or a turnkey payment-processing deployment. Reuse, modification, operation and redistribution of first-party material require the permission described in [LICENSE](LICENSE). GitHub viewing and forking rights and separately licensed components are preserved. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

- Hosted platform: [main.opentill.io](https://main.opentill.io)
- Public POS preview: [Try the POS demo](https://main.opentill.io/posdemo)
- User documentation: [User Guide](docs/opentill-user-guide.md)
- Builder integration documentation: [Builder Chips](docs/builders-chips.md)
- Publication scope and authorized setup: [PUBLICATION.md](docs/PUBLICATION.md)
- Licensing, business and support contact: [jason@opentill.io](mailto:jason@opentill.io)

## Repository layout

| Location | Purpose |
| --- | --- |
| `src/` | React interface, POS, dashboards, wallet and payment setup |
| `server/` | Express API, MySQL workflows, authorization and background services |
| `runtime/chip-mint/` | Separate pinned Metaplex/Umi dependency manifests for Chip NFT minting |
| `shared/` | Shared validation and payment/device policies |
| `public/` | Redistributable static assets, Chip SDK and downloadable public guide |
| `docs/` | Public guides and selected technical documentation |
| `server/tests/`, `src/**/*.test.mjs` | Automated checks; individual suites have different prerequisites |
| `vendor/bigint-buffer-safe/` | Independently implemented BigInt compatibility module with its own MIT license |

## What this copy includes

The application source and dependency lockfile expose the implemented workflows and their guards. A gateway tile, API route, catalog listing, passing unit test or successful build does not establish that a merchant can accept live payments. Provider approval, credentials, merchant verification, supported currency, Chip entitlement and physical-device testing remain separate requirements.

This publication excludes live databases, customer records, uploads, credentials, signing material, operational backups, APKs, private runbooks, restricted Social Scheduler implementation files and manufacturer product photographs whose public redistribution rights have not been verified. Some screens therefore lack deployment-specific content. The public User Guide describes the hosted platform; it does not promise that all hosted services are included or configured in this snapshot.

The two public guide copies remain identical: `docs/opentill-user-guide.md` and `public/opentill-user-guide.md`. See [publication limitations](docs/PUBLICATION.md#excluded-components-and-effects) for the effects of omitted files.

## Authorized local validation

The commands below are for maintainers or operators who have separate permission under [LICENSE](LICENSE). Use an isolated checkout without production credentials or a production database.

The `.nvmrc` selects Node **24.23.0**. The package engine range also permits Node 22.20 or later within 22.x, or 24.12 or later within 24.x. Use a compatible npm and inspect installation warnings.

```sh
npm ci --ignore-scripts
npm ci --prefix runtime/chip-mint --ignore-scripts
npm run check:syntax
node --test server/tests/user-guide.test.mjs
npm run build
```

The committed `.npmrc` sets `legacy-peer-deps=true` to reproduce the existing web dependency tree. Without it, the optional React Native peer chain attempts to resolve React 19 against this React 18 web app and a clean install fails. This is a known compatibility limitation, not a dependency upgrade or certification of React Native support. Keep the lockfile and this setting together. `--ignore-scripts` avoids dependency lifecycle hooks during initial installation; review any platform-specific setup that requires them before running it.

Install both dependency trees before backend/workflow tests or starting the API. `server/chip-chain.js` resolves Metaplex/Umi from `runtime/chip-mint/package.json`; a root-only install does not supply this runtime. The runtime manifests are included, but its `node_modules` is not. Installing it does not mint an NFT or authorize a transaction.

Keep `vendor/opentill-bigint-buffer-safe-1.0.0.tgz`: the dependency lock uses this reviewed local package. It is an intentional exception to the exclusion of deployment archives.

`npm run build` creates the frontend and generates translation artifacts; it does not start the API or verify external services. `npm run dev` starts only Vite. The full stack needs an isolated MySQL database and private environment configuration, as described in [authorized setup](docs/PUBLICATION.md#authorized-local-setup). Starting the API creates or updates schema and starts background workers.

Optional lead mining also needs a separately authorized CRM installation: set `OPENTILL_CRM_ROOT` to its local directory containing `mobile-app/Mining.php`. That external implementation is not included; the PHP worker reports unavailable when it is missing.

Do not treat every repository script as a harmless local test: some are administrative or staging workflow tools. Read their arguments and side effects first. The publication notes identify asset-dependent checks that cannot pass without separately supplied assets.

## Security reports

Report suspected vulnerabilities privately using [SECURITY.md](SECURITY.md). Do not include customer data, credentials, private keys or recovery material in public issues.
