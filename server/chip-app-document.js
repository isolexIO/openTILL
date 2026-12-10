// Hosted apps are allowed only in the dedicated, private Chip workspace.
// All other document directives and all other routes retain their existing CSP.
export function chipWorkspaceDocument(template, pathname) {
  if (!/^\/chipworkspace\/?$/i.test(pathname)) return template;
  return template.replace(/(<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*content=")([^"]*)(")/i,
    (_match, start, policy, end) => start + (/\bframe-src\s[^;]*;?/.test(policy)
      ? policy.replace(/\bframe-src\s[^;]*;?/, 'frame-src https:;')
      : policy + '; frame-src https:;') + end);
}
