# Workflow route audit

Run `node migration-audit/audit.mjs` from the application root to regenerate report.json and report.md. Run `node --test migration-audit/routes.test.mjs` to verify route discovery.

The scanner parses JavaScript with the existing TypeScript development dependency. It starts at server/index.js and follows local default imports actually mounted via app.use/router.use, including nested prefixes and optional dynamic default imports. It ignores route-looking comments, strings, backup files, and unmounted modules. It never executes application code or accesses the database.

ROUTE_DECLARED means a literal route path exists in that graph. It does not certify runtime availability, middleware ordering, HTTP method compatibility with the caller, authentication, tenant isolation, provider credentials, or successful acceptance tests. Conditional mounts are included even when their flag is disabled. Computed paths, aliases other than app/router, non-default imports, and dynamic workflow names require manual review. The generic :name fallback is not counted as an implementation.

The JSON report includes methods and source locations for review. Frontend discovery covers literal functions.invoke calls and /api/functions/ references. The historical legacy inventory in migration/FUNCTION_MIGRATION_STATUS.md also contains workflows without frontend callers.
