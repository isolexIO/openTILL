# Stripe catalog deployment seed (private operator instructions)

Run only after deploying the openTILL PAY routes, merchant eligibility checks, merchant setup screens, catalog whitelist and `public/chips/stripe_payments.svg`. The application must have initialized `card_gateway_availability` already. This script does not create database tables.

The seed publishes **openTILL PAY** at **$25 USD per month** (`RECURRING`, `MONTH`, USD pricing). This replaces the never-applied Free seed proposal. It creates a Chip only when no existing Chip mentions Stripe or openTILL PAY in its ID, name, slug or feature list. Other existing Chips are preserved exactly; `existing_terms_need_review: true` means terms differ and require manual review before advertising the new price. Multiple matches stop the seed for review. It enables only the Stripe gateway availability row, creating that row if absent. Other gateways and Chips are untouched.

The one authorized migration exception is the existing `opentill-feature-chain_link` draft named `openTILL Pay`, with status `DRAFT`, `is_active: false`, `ONE_TIME` billing, USD price 1, zero mint count, no merchant scope and exactly the `chain_link` flag. The seed keeps that ID and original creation date, replaces its unused draft configuration with the new `stripe_payments` monthly Chip, and reports `migrated_unused_draft`. It first locks and checks **all statuses** in `chip_purchase_orders`, plus references in `MotherboardInstall`, `ChipSubscription`, `ChipMint`, `ChipEntitlement`, `ChipPurchase` and `ChipInstallation`. Any history stops the transaction before backup or mutation. Missing history tables also fail closed. The original draft is backed up in full. No existing purchase or subscription obligation is repriced; the legacy `chain_link` runtime feature and existing merchant settings are not converted into Stripe access.

From the application directory, with its existing private environment configured:

```sh
node server/scripts/seed-stripe-chip.mjs
```

This is a dry run: no database mutation, audit insertion or backup file. Review `chip_action`, `chip_id` and `gateway_action`. The deployment operator then supplies the UUID of an active Super Admin and an absolute private backup directory **outside the application directory**:

```sh
node server/scripts/seed-stripe-chip.mjs --apply --actor-id <active-super-admin-UUID> --backup-dir <private-absolute-backup-directory>
```

The script takes a deployment advisory lock and serializable row/range locks, verifies the actor, writes and fsyncs an exclusive backup file (0600 on Linux), then commits the catalog/gateway changes and audit entry together. Failed backups prevent database writes; failed transactions roll back. Repeating the seed after success preserves the rows and creates no duplicate audit or backup. Output contains only IDs, change status and the private backup path/hash; connection credentials and query details are never printed.

The backup records the prior gateway row (or its absence), the proposed new or updated Chip, the full prior draft when migrated, and an existing Chip ID when preserved. Do not blindly restore it after merchants have claimed the Chip or administrators have changed availability. A reviewed rollback should first disable Stripe through Super Admin, then check purchases, installs and the current gateway version before any catalog removal. Never delete or reclassify a Chip with existing licenses as an automated rollback.

Availability is **not** payment readiness. The paid monthly Chip uses the ordinary DUC quote, merchant-approved wallet purchase/renewal and verified merchant-owned NFT flow, with network fees separate. Stripe processing fees and hardware are separate from the Chip subscription. This seed creates no merchant entitlements, installs, payment credentials, connected accounts, reader registrations, transactions or payouts. Stripe processing remains restricted to active live merchants in the U.S. and other supported countries with the verified Chip, eligible account/country/currency, required credentials, provider approval, webhook configuration and compatible internet reader for in-person payments. The seed does not evaluate that readiness. Super Admin → Payments → Payment gateways and the marketplace use openTILL PAY branding; Stripe is the processing provider. This seed preserves existing Chip copy as well as financial terms. For the US eligibility expansion, update only the existing Chip’s obsolete country-restriction descriptions with a separate backed-up text change; do not rerun the seed to change eligibility or gateway availability.
