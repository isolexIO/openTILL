# POS serial scale integration

Implemented 2026-11-27. Physical hardware has not been exercised in this development environment.

## Supported boundary

The driver implements Brecknell 6700U series NCI-SCP01, covering the documented 6702U, 6710U and 6720U protocol. The 6710U 15 lb and 30 lb variants are catalog candidates. USB must expose a virtual COM port; RS232 requires the correctly wired connection/adapter and OS driver. No generic HID, Ethernet, Bluetooth or arbitrary scale protocol is claimed. CAS SW20/SW50 remain standalone manual-entry candidates.

Protocol reference: [Brecknell 67XXU service manual](https://www.brecknellscales.com/en/wp-content/uploads/sites/10/2022/09/67xx-Serial-Scale_s_en_501145.pdf), sections 2.1, 7.1 and 7.5–7.6.1; [communications addendum](https://www.brecknellscales.com/en/wp-content/uploads/sites/10/2022/09/67XXU-Communication-Addendum_Tech-3-2.pdf). Browser transport follows [Chrome Web Serial documentation](https://developer.chrome.com/docs/capabilities/serial).

Use SCP01, output mode CMD and LEGACY 0, with commands enabled from the chosen COM port. **Configuration distinction:** the generic addendum/section 7.1 recommends LEGACY 2 for older integrations, but Table 5.3 (printed page 50) explicitly says that setting shortens the status to three bytes. This driver requires all four status bytes described in section 7.6.1, including the fourth byte's HOLD/mode/battery flags. It therefore requires unmodified output (LEGACY 0) and rejects shorter responses. Verify the actual firmware emits the complete frame; do not substitute missing status flags or assume a partial response is safe.

## Runtime behavior

- Merchant settings hold only enablement, protocol, baud rate and data format. Browser grants/ports are never stored in merchant data. Each register explicitly chooses its own port.
- The driver sends only `W\r`. It cannot zero, tare, change units, calibrate, open a drawer or initiate a payment.
- It drains old/unsolicited bytes, waits for a quiet input, bounds responses and deadlines, and requires the complete status-bearing frame. Unstable, HOLD, non-weighing, zero/nonpositive, range, hardware, calibration and low-battery statuses fail closed. Mixed lb:oz/count/percent units are rejected.
- The cashier explicitly inserts a reading, then confirms the cart line. Scale readings expire after five seconds, including at confirmation. Starting another read invalidates the previous selection. Product, merchant, staff and station changes invalidate the prior session; connections are closed on cleanup.
- Conversion supports kg/g/lb/oz with up to six decimal places, without rounding weight to monetary cents. The existing 1,000 quantity limit remains; larger gram amounts require a suitable catalog unit such as kg.
- Manual entry accepts only finite positive bounded values. Cart lines keep quantity 1 with an extended weighed price. Order payloads carry actual weight as quantity and catalog price per unit, across wallet/card, preview, cash and kitchen paths. Held tickets restore that representation; ambiguous legacy weight totals require reweighing. Server catalog pricing/authorization remains authoritative.

## Configuration and acceptance

Use the public User Guide's connected-scale steps. Validate the exact model's legal-for-trade status, calibration, local installation approval and permitted units independently; software support confers none of these.

Before accepting live sales, an operator must test the actual scale/OS/driver/browser combination with known loads: positive stable load; zero; motion; overload; HOLD; tare/net; unit conversion; unplug; blocked permissions; two products scanned in sequence; cancelled/reopened dialogs; staff/merchant switching; cash, hosted-card and Solana order totals; held-ticket restore; and printed receipt quantity/price. No physical pass is recorded here.

Automated coverage: `node --test server/tests/serial-scale.test.mjs` exercises parser/status rejection, freshness, conversion, bounded serial transport, disconnect/reconnect and cancellation races, write failures/hangs, and weighted quantity/rounding against the actual server pricing helpers.
