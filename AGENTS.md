# User guide maintenance

Whenever a feature is added, changed or retired and the change needs user explanation, update the relevant user-guide instructions in the same release. This applies across every role and feature, not only the page being edited.

- Maintain the public guide in `docs/opentill-user-guide.md` and copy the exact content to `public/opentill-user-guide.md`. The public page and download both use the public file.
- Keep Super Admin operations, credential configuration and vault authorization instructions out of the public guide. Maintain applicable private instructions in `src/components/support/userManualSections.js` and the relevant admin UI.
- State current availability and prerequisites accurately. When retiring a feature, remove obsolete UI and promotional claims, explain the replacement or retirement, and preserve historical financial records.
- Use the current release date and run `node --test server/tests/user-guide.test.mjs`. Publish the guide with the corresponding feature changes and verify the served copy.
