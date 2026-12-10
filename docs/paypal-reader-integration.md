# PayPal Reader Connect integration

Reviewed 2026-12-08. This is an engineering/operations document, not a public promise of live card acceptance.

## Current scope

The merchant PayPal settings provide a separate physical-reader setup path. Device Shop lists the new PayPal Reader under Card readers with the PayPal MSP filter. Its status is **Payment integration testing pending**. The existing PayPal online checkout and customer-phone QR tender retain their current credentials and behavior.

Reader Connect uses dedicated merchant authorization, reader/account binding and Wi-Fi connectivity. Online PayPal REST app credentials and `/v2/checkout/orders` capture IDs are not Reader Connect authorization or receipt references.

Physical-reader financial dispatch is not released. No payment, refund, hardware purchase or provider access request was submitted as part of this preparation. The user has no PayPal reader yet. Provider credentials, approved merchant access and a provisioned physical test reader are required before end-to-end validation.

## Official references

- [Payment integration and hardware matrix](https://developer.zettle.com/docs/payment-integrations/overview): Reader Connect supports web/Windows through REST and WebSockets, with the new PayPal Reader over Wi-Fi. Older Zettle Reader and the all-in-one PayPal Terminal are not listed as supported Reader Connect hardware.
- [Reader Connect walkthrough](https://developer.zettle.com/docs/get-started/user-guides/take-payments-using-reader-connect).
- [Reader Connect API overview](https://developer.zettle.com/docs/payment-integrations/reader-connect/overview).
- [Reader connection/session guide](https://developer.zettle.com/docs/payment-integrations/reader-connect/user-guides/create-a-websocket-connection).
- [Payment requests and results](https://developer.zettle.com/docs/payment-integrations/reader-connect/user-guides/make-payments).
- [Current API market page](https://developer.zettle.com/docs/api) says United States supported; [older APIs/SDKs market page](https://developer.zettle.com/docs/get-started/concepts/zettle-apis-sdks) says US APIs not supported. Request explicit confirmation of Reader Connect eligibility for the intended US accounts instead of assuming either statement applies to every product.
- [Actual PayPal Reader product photo source](https://www.zettle.com/gb/payments/card-reader). The regional product page is image provenance, not evidence of US model availability or pricing.

## Release requirements

Before enabling a physical-card tender, verify all of the following with the issued provider access and real hardware:

1. Merchant authorization, account/organization identity, currency, region and exact reader ownership match.
2. Server-priced cart, active staff PIN, merchant/station scope and enabled gateway/Chip are checked before dispatch.
3. Durable attempt reservation, stable request reference and cross-provider overlap locks prevent repeated charges after timeouts or page reloads.
4. Authenticated provider results bind the exact account, reader, payment reference, amount and currency. Browser events never settle an order.
5. Duplicate receipt rejection, interrupted response recovery, cancellation racing with payment and safe reconciliation after entitlement changes work.
6. Physical chip/contactless/PIN flows, decline, cancellation, disconnected reader, interrupted network, receipts and required provider certification pass.

Keep raw PAN, security codes and PIN data on PayPal's approved hardware. Never send real cards through a presumed sandbox or use a mock result to complete a production order.
