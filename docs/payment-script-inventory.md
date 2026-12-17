# openTILL payment page script inventory

Reviewed in source on 16 December 2026. This records the purpose and technical controls of the application scripts. It is not an attestation, a complete browser observation or evidence of provider certification.

| Source or component | Why it runs | Integrity and validation |
| --- | --- | --- |
| Local application module and module preloads | Render the workspace, POS and online checkout | Production build pins these tags using SHA-384. The release check recomputes digests from emitted bytes. |
| Local deferred modules | Load features and payment integrations as needed | Same-origin application build and change review. Entry integrity does not cover every deferred module. |
| North checkout and metrics | North hosted entry and device checks | The application loads the checkout SDK from the checkout.north.com origin. The separate metrics.north.com origin is permitted for North. Review provider updates and the scripts loaded transitively. |
| PayPal Web SDK v6 | PayPal provider-controlled card fields and payment components | Review the live and sandbox loader origins and PayPal subresources. Both PayPal and PayPal Objects origin families remain permitted for provider functionality. |
| Google Identity Services | Account connection in settings | accounts.google.com is permitted. It is not needed to collect card details. |
| Public homepage measurement | Aggregate public home visits only | Restricted to a sandboxed frame with no same-origin access, no referrer and no storage consent. No tag manager script runs in the parent application document. |

Review history and business justification are required for additions. The provider SDKs are maintained externally and do not have application-controlled content hashes. A content security policy narrows script origins. It cannot prove that an allowed script remains safe. Check the actual browser-delivered headers, markup, scripts, embedded frames and change alerting on each supported hostname and checkout channel. Retain dated observations and approvals separately.

See the [PCI SSC Document Library](https://www.pcisecuritystandards.org/document_library/) and [PCI SSC guidance for embedded forms and redirects](https://www.pcisecuritystandards.org/faqs/1588/).
