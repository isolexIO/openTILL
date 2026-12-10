# Security reporting

Send suspected vulnerabilities privately to [jason@opentill.io](mailto:jason@opentill.io), with the subject `openTILL security report`.

Include the repository commit, affected component, prerequisites, a minimal reproduction using synthetic data, observed impact and a suggested fix if available. State whether the issue was observed in a local authorized environment or the hosted service. A source review finding alone does not establish production exploitability.

Do not put credentials, access tokens, customer records, payment-card details, staff PINs, wallet recovery phrases, encrypted wallet backups or private keys in an issue or email. Redact screenshots and logs. If sensitive evidence is necessary, describe what it contains and request a suitable transfer method first.

Public source visibility does not authorize testing accounts or systems you do not control. Use an authorized local/staging environment and synthetic records. Do not attempt live payments, cross-merchant access, social engineering, denial of service or extraction of third-party data as part of an unsolicited report.

The repository does not publish a guaranteed response time, bounty or blanket testing authorization. Coordinate disclosure before publishing details that could expose users. Third-party provider vulnerabilities should also follow the affected provider's reporting process.

Maintainers should preserve authorization, staff-PIN checks, tenant isolation and financial reconciliation while investigating. Never resolve an alert by deleting payment history, widening access or accepting an unreviewed integrity baseline. The public snapshot excludes production credentials and monitoring state; it is not evidence that a hosted incident is resolved.
