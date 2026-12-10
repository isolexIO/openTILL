# Ambassador MSP submissions

MSP means merchant services provider. The dashboard’s MSP submission guide explains the three supported setup paths without changing payment authorization or referral ownership.

## Before submitting

1. Record the prospect in Leads and obtain permission to discuss payments.
2. Share the merchant invitation from Merchants so openTILL records the ambassador referral during signup.
3. Collect business/contact/location information, estimated card volume and average ticket, terminal/location counts, current provider and hardware, and desired start date.
4. Use the provider’s secure underwriting workflow for bank information, tax IDs, identity documents and agreements. Never place credentials, card numbers or recovery phrases in setup forms or notes.

## Shift4

Ambassadors sign in to the official Shift4 Dealer portal using **their own Shift4-issued dealer account** and submit merchant applications directly through the workflow available to that account. They should confirm the signed-in dealer identity, follow Shift4’s requested underwriting steps and track application status in the provider portal. An openTILL form is not required before direct submission.

The merchant should still join openTILL through the ambassador’s invitation. Keep the lead’s non-sensitive application reference and next step current. openTILL referral attribution and Shift4 dealer attribution are separate; submitting through one does not automatically establish the other.

The openTILL Shift4 tool’s dealer signup form requests the ambassador’s own dealer/sub-agent access. Its application-support form is optional help from Super Admin. These internal requests do not create portal credentials, submit a merchant’s Shift4 application or accept agreements. Use **Your setup requests** to refresh status, page through older support requests and update submitted or information-needed requests. Merchant underwriting status must be checked in the ambassador’s own Shift4 portal.

## North

Open **North & AppSubmit** and review **Ambassador North AppSubmit profiles**. Use only the active profile’s actual **Open your North application link**. If the profile is missing, awaiting approval or paused, contact Super Admin. Do not invent a source suffix or replace the link with a general agency or another ambassador’s link.

The merchant first joins openTILL through the ambassador’s invitation. Their payment settings then resolve the stored referral’s North application link. A profile attachment preserves attribution; it does not prove processing approval or earned residuals.

## CardPointe

Record the lead and have the merchant use the ambassador invitation. The merchant owner/authorized administrator or Super Admin requests the CardPointe connection from the merchant’s Card terminals settings. Confirm the exact CardPointe-provisioned device and approved merchant association before ordering hardware or promising activation.

## Status and readiness

Submitted, reviewing, information needed, handed to provider and closed are internal openTILL request states. They do not replace the application status in the provider portal. Provider approval and active terminal payment readiness are separate. An ambassador can submit directly through an approved Shift4 dealer account while the openTILL connector is pending. Shift4/CardPointe automatic dispatch still requires implemented and verified connectors, approved integration access and device testing. North’s existing terminal integration requires its approved merchant configuration and certified device.

Internal guide links open **in-page dashboard tabs**, using the optional `onOpenTool(id, options)` callback. Provider-specific terminal links pass `devices` with `{msp, category:'terminals'}`; the general comparison passes `{category:'terminals'}`. The optional `toolHref(tab)` callback supplies fallback links that preserve an administrator’s selected ambassador context. Internal links have no new-browser-tab target. The official Shift4 Dealer portal is an external website and opens in the same browser tab for direct provider sign-in and submission. Save unsaved openTILL drafts before leaving.
