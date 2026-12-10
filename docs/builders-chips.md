# Build, submit and run a Chip

A builder Chip is an app hosted by openTILL on devbox and opened inside the merchant workspace. The complete flow is **Build → Prepare submission → Test and publish → Mint → Open Chip**. Use the guided wizard below or provide your own app package/repository. Builders do not need their own hosting account or domain.

## Create a Chip with the guided SI wizard

Sign in with your own live Builder account and open **Builder Dashboard → Build with SI** to turn a description into a Chip review package. The wizard guides you through **Idea → Questions → Build → Review → Submit**. Demo and impersonated sessions cannot generate or submit Chips. **Submit New Chip** remains available when you already have your own implementation.

Describe who the Chip helps, what it should do and one example of a successful result. The configured AI service processes your idea and answers, so use sample information and keep private business records and credentials out of the conversation. Keep the combined brief concise; if the wizard asks you to shorten it, retain the essential workflow, data needs and limitations. Answer the short follow-up questions, review the proposed scope, and supply the Chip's name, USD price and billing period, version, support details and distribution terms. Confirm that you have the necessary distribution rights. Free Chips have a zero price; paid amounts use at most two decimal places. Freemium currently records one price and interval; it does not create a free tier or paid-upgrade flow. Selecting a category or pricing model does not grant extra platform capabilities.

The first wizard version prepares a complete app for one of four supported workflows:

- **Checklist:** a merchant's task or procedure checklist.
- **Notes:** a small workspace for the merchant's notes.
- **Record tracker:** a small collection of manually entered records.
- **Calculator:** numeric inputs with simple addition, subtraction, multiplication, division or percentage calculations.

SI defines the workflow from your description and answers, and openTILL builds it using maintained Chip SDK templates. These are manual data tools; scheduled automations and conditional workflows are outside this wizard's first version. It does not generate arbitrary custom application code. Use **Submit New Chip** with your own implementation for advanced behavior outside these workflows.

Calculators support two to six inputs for addition or multiplication, and exactly two inputs for subtraction, division or percentage. Subtraction and division use the first input followed by the second; percentage means first input × second input ÷ 100. Check the generated labels and input order against your intended calculation. Custom formulas require a separately built app.

These apps use their own merchant-separated JSON storage. Live POS records, customer data, payments, wallets, hardware, external providers and server programs require separately reviewed integrations. An idea that depends on those capabilities may need a different supported scope or platform integration work before it can become a functioning Chip. Review any proposed standalone alternative and explicitly accept that scope before building it. Do not treat a demonstration or generated description as a live connection.

Before building, confirm that the generated app, source and documentation may be publicly accessible as browser assets, including before marketplace approval. Never include passwords, recovery phrases, provider tokens, customer details or other confidential information. **Save draft** preserves your current answers and details before generation. Local AI can take several minutes and works best on a smaller, complete first version. Use **Saved drafts** to return to a saved session and check progress; use the displayed retry action after a failure rather than starting duplicate submissions. Question generation, app generation and AI retries share a daily allowance. If that allowance is reached, wait until the next UTC day as instructed. An interrupted AI step requires an explicit retry.

When generation succeeds, the wizard prepares the app package, marketplace fields, merchant setup instructions, documentation, source links and review materials. It uses the standard Builder Chip artwork. openTILL hosts the generated source and documentation alongside the immutable package, so this wizard does not require a separate GitHub repository or hosting account. **Download package** provides the prepared files, including `chip-spec.json` describing the configured workflow; the wizard's archive limit is 1 MiB. Check the exact generated contents, pricing, version, prerequisites and limitations before continuing. **Revise answers & details** allows changes; saving changed details clears the ready result and requires a new build and preview. Earlier package URLs remain immutable.

Run the in-page preview with sample data. Confirm that it connects, completes the intended workflow, handles mistakes, and saves and reads back its own data within the preview session. **Reload preview & clear sample data** resets that temporary storage. Preview does not access real merchant accounts. Validated workflow data, template compilation and package checks do not establish that the app meets your business requirements; the builder's preview check and the platform's publication review remain separate.

After reviewing the content and testing the preview, select **Submit for review**. A successful response supplies the actual submission status; a generated package alone is not a submitted or published listing. If confirmation is interrupted, use **Check status**, then **Retry same submission** if needed. This preserves the reviewed package and submission identifier; do not rebuild or start another draft to force a result. The platform team still tests the exact package before approving publication. The wizard does not approve Chips, mint an NFT, activate merchant features or send payments.

## 1. Start with the working template

Download the [starter app](/chip-sdk/example.html), save it as `index.html`, and adapt it to your feature. The [openTILL Chip SDK v1](/chip-sdk/v1.js) connects the app to the merchant workspace and saves the app’s own data separately for each merchant and Chip.

For the quickest deployment, upload a self-contained `.html` app or a ZIP containing your built static web app, with `index.html` at the archive root. Use relative asset paths such as `./assets/app.js`; build tools must use a relative asset base. Include your bundled JavaScript, CSS, fonts and images. openTILL validates and hosts the uploaded version, assigns its URL and keeps that package immutable. Do not upload `.env` files, passwords, provider keys, server scripts, `node_modules`, source maps or private merchant data. App files are browser-delivered public assets, including during review.

The upload limit is 10 MB, with at most 500 archive entries and 30 MB expanded. Encrypted ZIPs, symlinks, hidden files and paths outside the package are rejected. Upload the contents of your build folder, not a ZIP with another top-level folder around `index.html`.

For automatic repository preparation, commit your built static files to a public GitHub repository. Add `opentill-chip.json` at the repository root:

```json
{
  "schema_version": 1,
  "runtime": "static",
  "version": "1.0.0",
  "root": "dist",
  "files": ["index.html", "assets/app.js", "assets/app.css"]
}
```

`root` is the relative folder holding the built app; omit it or use `""` when files are at the repository root. List every required app file, including `index.html`. Use relative asset URLs. The repository importer allows up to 64 files totaling 10 MB and applies the same static-file protections as an upload. The prepared candidate uses the manifest version; increment it when you prepare an update. Use the repository URL or a `/tree/<full 40-character commit>` URL to pin a release.

When you submit without an upload, openTILL automatically queues the supported repository, resolves its exact source commit, validates the listed files and hosts an immutable package for review. Follow progress in **Builder Dashboard → My Chips**. **Prepare repository** retries after correcting the repository; **Prepare latest version** prepares a new candidate from the configured source. It never replaces an approved app by itself. Each new candidate still needs testing and publication approval.

If your repository needs a build or a server-side service, submit its repository, version and deployment instructions without an app upload. The preparation status explains the additional work required. A repository or README link alone is not a runnable app. Uploaded PHP, Python, Node services and install/build commands are not automatically executed on devbox. Server features need a supported, reviewed platform service; they cannot acquire platform credentials or merchant access from their repository manifest.

Hosted app packages run in a browser sandbox. They cannot read the openTILL page, cookies or browser storage. Use the SDK below for the Chip's saved data. Package assets and the official SDK are allowed; arbitrary remote scripts, network requests, nested frames, popups and form submissions are blocked. A backend or external provider connection needs a separately reviewed integration. Existing externally hosted, approved apps retain their existing review process, but new builders are not required to provide external hosting.

## 2. Connect to openTILL

Include the SDK, then connect before enabling your app’s controls:

```html
<script src="https://main.opentill.io/chip-sdk/v1.js" crossorigin="anonymous"></script>
<script>
(async () => {
  const chip = await window.openTILLChip.connect();
  const context = await chip.context();
  const saved = await chip.getStorage();
  document.querySelector('#merchant').textContent = context.merchant_name;
  // Call this from your app’s Save button with the complete JSON object.
  // await chip.setStorage({ ...saved, notes: 'A merchant-specific note' });
})();
</script>
```

The downloadable starter includes the UI and error handling. Open it through the reviewer preview or an activated merchant Chip; opening it as a standalone page does not grant merchant access.

The SDK supports:

- `await openTILLChip.connect()` returns a client connected to the openTILL workspace.
- `await chip.context()` returns merchant ID/name and Chip ID/name for this session.
- `await chip.getStorage()` returns this merchant’s saved JSON object for this Chip, initially `{}`.
- `await chip.setStorage(data)` saves and returns the complete JSON object. Read storage first.
- `chip.dispose()` closes the SDK client and releases its listeners.
- `await chip.requestService(service, operation, data)` calls an explicitly enabled platform service for the exact reviewed app. This is unavailable to ordinary static apps unless that service is separately integrated and approved; a manifest cannot enable it.

Storage is limited to 64 KB per merchant/Chip and 32 levels of nesting. Use ordinary JSON objects, arrays, strings, finite numbers, booleans and null. If another session changes the data, reload with `getStorage()` and let the user resolve the conflict before saving again. Do not silently overwrite their work.

The SDK has no access to wallets, passwords, staff PINs, payments, orders, customer records or other Chips’ storage. Never store private keys, provider tokens or passwords in Chip storage. Any separately deployed backend and external providers must use their own authentication. A merchant ID returned by the browser SDK is not a server authentication credential. Additional POS APIs or payment permissions require a separate supported integration; they cannot be requested in a submission’s feature flags.

## 3. Submit one review package

Create your builder account and profile, then open **Builder Dashboard → Submit a Chip**. Provide:

- Name, description, category and optional artwork.
- An optional ready-to-run **App package** (`.html` or built static `.zip`), app version such as `1.0.0`, and merchant setup instructions. For a self-contained app, say that no additional setup is required. openTILL assigns the hosting URL.
- Repository and documentation links, including tests, the release/commit reviewed, supported browsers and any external accounts or costs.
- Free, one-time or subscription pricing in USD, with a billing period when applicable.

The standard Builder Chip artwork is used when you do not supply your own. Submissions go into review and appear in your dashboard with feedback. Do not include credentials in the submission.

The reviewer selects the automatically prepared package or uploads a prepared deployment, then opens **Test App** in an isolated preview with sample data. Ordinary SDK storage lasts for that preview session. A supported service can keep separate reviewer test data; the Social Scheduler preview simulates publishing and stops preview work after 24 hours without activity. Preview does not use a real merchant account, mint an NFT or send a payment. Test that the app connects, performs its main task, saves and reloads data, and explains any provider setup. Only the tested package/version is published for merchant minting. A legacy listing without a tested deployment remains marked **App setup required**.

## 4. Merchants mint and open the Chip

An active merchant owner opens the published listing, chooses the merchant’s SMPF wallet, and selects **Review mint & activation**. The wallet approval covers the displayed DUC price and Solana network/NFT costs; Free Chips cost 0 DUC but still need SOL.

After finalized confirmation, openTILL installs and enables the license. The merchant selects **Open Chip** from the detail page or **Motherboard → Builder extensions**. Eligible merchant owners, admins and managers can use the enabled app. Staff and preview/demo accounts cannot use this live app workflow.

Each merchant has separate saved data. Disabling the Chip, expiry, loss of NFT ownership, withdrawal of approval or a suspended builder blocks further app access. An open workspace rechecks access periodically and each storage request is authorized again. An approved app/version change requires reopening the workspace. Moving the NFT to another merchant does not transfer the merchant license.

## 5. Maintain your listing

Use your public builder profile to showcase approved listings. openTILL hosts the approved package; you maintain the code and documented prerequisites. A replacement package, version or setup change requires another test and publication review. Uploading a package alone never replaces an approved version. Existing purchase records and prices are preserved by review; changing a listing does not silently rewrite historical payments.

For support, provide the Chip ID, app version, safe error text and reproduction steps. Keep account and wallet secrets out of tickets and screenshots.

## Social Scheduler availability

The hosted Social Scheduler release provides merchant-separated promotion drafts, schedules, history and cancellation using openTILL's reviewed scheduler service. Its current publishing mode is **Simulation**: due posts are marked simulated and are not sent to X, Facebook or Instagram. The server processes schedules while the browser is closed. Each workspace allows up to 500 saved posts or 4 MB of serialized saved content, including recovery records. Canceled posts remain in history and count toward these limits. Live social posting requires a separately configured and verified provider integration with each merchant's permission. Do not treat a simulated result as a published promotion, and do not enter provider tokens in app storage or submission fields.

Browser references: [iframe sandboxing](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe) and [cross-origin messaging](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage).
