# Card processing setup

## Super Admin

Open **Payments → Payment gateways** to enable or pause the supported gateways, including **openTILL PAY (Stripe)** for eligible merchants in the United States and other supported countries. Enabled means the gateway may be configured. Merchant approval, credentials, Chip entitlement where applicable, and terminal certification remain required. North also obeys the existing card launch availability setting. Disabling a gateway blocks new charges; verification of previously initiated payments continues.

The **Card processing applications** queue receives Shift4 merchant requests, ambassador dealer signup requests, and CardPointe connection requests. Filter requests, download a plain-text summary, open the official Shift4 Dealer portal, and record review progress. Review messages are visible to the applicant. “Handed to provider” is an internal tracking status, never merchant approval or terminal activation. No external application is submitted automatically.

## Ambassadors

Open **Ambassador dashboard → Shift4 applications**. Log into the official Shift4 Dealer portal with your own provider-issued account, create the merchant application there and submit it directly to Shift4. Track the application in Shift4. If you need dealer access, use **Request dealer access** to ask Super Admin to coordinate onboarding; **Application help** is optional support. These openTILL requests do not create a Shift4 login or automatically submit an application, and their status is separate from the portal. Submitted and information-needed openTILL requests can be updated. Account IDs and referral ownership are derived on the server, not editable form fields. A prospect request does not create a merchant account or promise commissions.

North applications retain their existing assigned AppSubmit profile and parent-agent flow. The new Shift4 controls do not change North referral assignments, residual calculations or payout settings.

## Merchants

Open **System menu → Payments → Card terminals**. Select a preferred provider and save. For North, continue to the existing application tab, which resolves the merchant's assigned ambassador AppSubmit link. For Shift4 or CardPointe, submit business/contact/terminal details for Super Admin to coordinate setup. Existing terminal make/model helps check compatibility; any arbitrary card reader cannot be assumed compatible.

The form requests initial business details only. Tax IDs, bank information, identity verification, card details and agreements belong in the provider's secure underwriting workflow. Do not put passwords or API keys in forms or review messages.

## openTILL PAY — Stripe connection

Eligible merchants in the United States and other supported countries use **Payments → openTILL PAY**, **Settings → openTILL PAY**, or the **openTILL PAY** System Menu tile. Settings also links to the same setup from Payment gateways and Devices. The program is powered by Stripe; Connect Stripe, Continue Stripe verification and Open Stripe dashboard use the merchant's own Stripe account.

The active **openTILL PAY** Chip is $25 USD monthly, payable in DUC with explicit wallet approval for purchase and renewal. Provider fees, hardware, SOL fees and NFT rent are separate. Registration country and interface language do not establish Stripe card-processing eligibility; confirm actual connected-account capabilities and regional reader availability. The platform gateway, merchant country, active Chip entitlement, live provider credentials/webhook, verified Connect capabilities and confirmed catalog currency all remain required. Confirm the currency the existing catalog numbers already represent; this performs no FX or repricing. Select **Use openTILL PAY for POS & online checkout** explicitly after readiness passes.

After Chip activation, **Continue openTILL PAY setup** on Chip detail, completed checkout, Motherboard or My Chips opens the same payment panel. Activation does not create a Stripe account or complete provider verification. The live merchant owner must save the real legal business country and address, connect the account and finish Stripe verification. Use **Complete your business details** when the panel identifies a missing country. If an onboarding link expires, return while signed in and choose **Continue Stripe verification** for a fresh link to the existing account.

The setup panel displays the verified Stripe Connect **Default Payments Scheme** snapshot: **0.8% platform fee**, checked in Stripe Dashboard on **December 9, 2026**. It is not a live pricing feed or the total cost of processing. Stripe processing and any additional agreement/account fees remain separate, along with the $25 USD monthly Chip. Confirm each account's actual pricing and any custom assignment before quoting a combined rate. The snapshot must match the configured Stripe platform identity; it does not change charge calculation or add an API fee override. Recheck Dashboard changes before updating the displayed snapshot.

In **Connect a card reader**, create the Terminal location for the connected merchant account and real country. Display the device registration code on the Stripe-provisioned reader, enter it and choose Register reader. Choose **Refresh account & readers** and confirm the reader is supported and online. Eligible owners configure POS staff PINs through the dedicated panel; card payment authorization still requires the active station and its legitimate staff PIN.

The server-driven reader allowlist is **BBPOS WisePOS E**, **Stripe Reader S700**, **Stripe Reader S710**, and **Stripe Reader T600**. Device Shop lists these under Card Readers with the openTILL PAY provider label. Confirm country availability and provider provisioning before purchase. Use Wi-Fi or supported Ethernet accessories; S710 cellular service is country/configuration dependent. The current connector requires online connectivity. Reader M2, WisePad 3, Bluetooth/mobile-SDK hardware and older P400 readers are excluded. Unsupported account readers are not selectable for live POS; simulated readers are not live devices. A catalog entry or registration response is not evidence of a tested physical terminal. Complete device/payment/receipt testing before a merchant starts trading.

## Payment readiness and current limits

POS and customer display use merchant-specific readiness. North in-person payments still require the direct Ingenico SI Cloud integration, provisioned hardware and separate device/channel approval; online Embedded Checkout approval does not enable it. A saved preference for an unconfigured terminal does not start payments through another provider. PayPal phone QR and hosted online checkout are separate workflows, not a tap/dip/swipe reader connection. MoonPay Commerce serves supported online ordering and invoices. A terminal response must verify the full payment; a pending or uncertain outcome is not described as a decline.

Shift4 and CardPointe currently support setup requests and provider preference, **not automatic terminal dispatch**. CardPointe now also has separate sandbox/production readiness panels, a Super Admin merchant association form and a read-only Gateway connection check. Server-only Gateway and Integrated Terminal adapters are prepared, with simulated transport tests; they are not released charge endpoints. Automated CoPilot application creation/status synchronization, checkout and recurring billing still require the exact provider contract, issued credentials and end-to-end certification. No live card charges or external applications were used to test this release. The gateway switches cannot bypass this limitation.

For private configuration and provider access requirements, see the restricted operational manual and `cardpointe-api-contracts.md`. Keep the credential file outside the application web root; `cardpointe-config.example.json` contains no credentials. The prepared `cardpointe-access-request.txt` is a draft and has not been sent. A verified Gateway MID response does not verify merchant legal ownership or provider residual attribution.

Official integration references:

- Stripe server-driven Terminal: https://docs.stripe.com/terminal/payments/setup-integration?terminal-sdk-platform=server-driven
- Shift4 Commerce Engine: https://docs.shift4.com/guides/device-functionality/commerce-engine
- Shift4 cloud sale: https://docs.shift4.com/apis/payments-platform-rest/openapi/transactions/transactionssale
- Shift4 Dealer portal: https://dealer-portal.shift4.com
- North semi-integrated options: https://developer.north.com/products/in-person/semi-integrated
- CardPointe terminal connect: https://developer.fiserv.com/product/CardPointe/api/post/api/v2/connect?branch=active
- CardPointe terminal charge: https://developer.fiserv.com/product/CardPointe/api/post/api/v4/authCard?branch=active
