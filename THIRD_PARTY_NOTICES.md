# Third-party and separately licensed material

The repository's proprietary license applies only to the first-party material within its stated scope. It does not replace third-party licenses, public-domain status, separate component licenses or trademark rights. Preserve the notices supplied with each component when exercising that component's license.

This source snapshot contains dependency declarations and a lockfile; it does not redistribute `node_modules` or compiled application bundles. Installing or distributing dependencies brings their own terms into scope. This inventory highlights material reviewed for this publication; it is not a complete license clearance or a substitute for the exact licenses shipped with the installed versions.

## Included component and data exceptions

| Material | License or status | Notice location |
| --- | --- | --- |
| `@opentill/bigint-buffer-safe` 1.0.0 | MIT; copyright 2026 Isolex Corporation | [Component LICENSE](vendor/bigint-buffer-safe/LICENSE), also retained inside the required local `.tgz` package |
| Natural Earth-derived map outlines/reference data | Public domain | [Map provenance](server/data/admin-map-geography.LICENSE.md); [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/) |

The BigInt module is an independently implemented first-party component with an explicit MIT grant. Its separate license remains applicable even though the rest of the repository is proprietary. Keep its source, license, tarball and lockfile consistent.

## Dependency licenses requiring particular attention

The checked lockfile contains the following declarations. Confirm the exact installed package's license before distributing a build; do not replace these terms with the root proprietary notice.

| Dependency | Declared license | Publication consideration |
| --- | --- | --- |
| `rpc-websockets` 9.3.9, required by `@solana/web3.js` | LGPL-3.0-only | Preserve its license and assess the LGPL requirements for the actual distribution/bundling method. The root restrictions must not remove rights granted for this library. |
| `react-leaflet` 4.2.1 and `@react-leaflet/core` 2.1.0 | Hippocratic-2.1 | Retain the complete license and attribution, including its use conditions and any notices for modified versions. Older MIT-covered portions have their own retained notice. |
| WalletConnect `sign-client`, `core`, `utils` and associated 2.26.0 `types` packages | `SEE LICENSE IN LICENSE.md` — WalletConnect Community License Agreement | This is not an MIT declaration. The installed agreement has attribution, distribution, network and commercial-use conditions. Review its current applicability to the chosen integration and account. |
| `dompurify` 3.5.1 | MPL-2.0 OR Apache-2.0 | Preserve the license and document the applicable option when distributing it. |
| `rgbcolor` 1.0.1 | MIT OR SEE LICENSE IN FEEL-FREE.md | Preserve the license for the option used. |
| `caniuse-lite` 1.0.30001819, a development dependency | CC-BY-4.0 | Retain the applicable attribution/license when redistributing this dataset. |

WalletConnect attribution supplied by the installed agreement:

> Portions © 2025 Reown, Inc. All Rights Reserved

That attribution alone is not a replacement for the complete agreement or its other conditions. Applications or services distributing or using these packages must review the agreement included in each package. A GitHub source publication does not grant a separate Reown account, commercial license or provider approval.

Many remaining dependencies use MIT, Apache-2.0, ISC or BSD-family licenses. Their notices still matter. Some lockfile entries omit license metadata even when the installed package contains a license; absence of a lockfile field is not permission to treat a dependency as proprietary. Before distributing a compiled frontend, APK, installer or dependency bundle, produce a complete version-specific notice inventory and check any source/redistribution requirements.

## Separate Chip mint runtime

`runtime/chip-mint/package.json` and `runtime/chip-mint/package-lock.json` declare a second dependency tree, installed with `npm ci --prefix runtime/chip-mint --ignore-scripts`. No runtime `node_modules` files are published. The runtime package's `UNLICENSED` declaration does not override any dependency's license.

| Direct runtime dependency | Pinned version | Installed package declaration |
| --- | --- | --- |
| `@metaplex-foundation/mpl-token-metadata` | 3.4.0 | Apache-2.0 |
| `@metaplex-foundation/umi` | 1.4.1 | MIT |
| `@metaplex-foundation/umi-bundle-defaults` | 1.4.1 | MIT |
| `@metaplex-foundation/umi-web3js-adapters` | 1.4.1 | MIT |

The December 10, 2026 installed-runtime inventory covers 77 locked package locations, including transitive dependencies: 65 MIT, four Apache-2.0, three BSD-3-Clause, two ISC, one BSD-2-Clause, one LGPL-3.0-only and one package with an Unlicense/public-domain notice and a separate WHATWG derivation notice. These are package-location counts, not counts of unique projects or a license-compliance certification.

In particular, the runtime also includes `rpc-websockets` 9.3.9 under LGPL-3.0-only. Preserve and review its distribution obligations separately from first-party restrictions. `eyes` 0.1.8 lacks a package license field but supplies an MIT license in `LICENSE`. `text-encoding-utf-8` 1.0.2 supplies its notice in `LICENSE.md`, identifying Encoding Standard-derived indexes, algorithms and comments before the public-domain dedication for the remainder; retain that distinction. The installed `mpl-token-metadata` package declares Apache-2.0 but has no top-level license file, so obtain and verify the corresponding upstream license/notice material before redistributing a dependency bundle. The Umi packages include their MIT license files.

This inventory supplements the main application dependency notes above. A runtime install or successful workflow test does not establish permission to relicense a dependency, redistribute an external service or execute live minting.

## Excluded material and third-party marks

The review-only Social Scheduler payload and manufacturer product photographs are not granted to recipients by this publication. The technical provenance of a photograph is not a redistribution license. See [publication exclusions](docs/PUBLICATION.md#excluded-components-and-effects).

Names, logos and trademarks of payment processors, wallet providers, device manufacturers and other suppliers remain their respective owners' property. References identify integrations or compatibility requirements; they do not grant branding rights or imply endorsement.

## Country flags

The header uses artwork from [flag-icons 7.9.0](https://github.com/lipis/flag-icons) by Panayiotis Lipiridis. The bundled sprite is in [src/assets/country-flags.png](src/assets/country-flags.png). Retain the [MIT copyright and license notice](public/flag-icons-LICENSE.txt) with the artwork.
