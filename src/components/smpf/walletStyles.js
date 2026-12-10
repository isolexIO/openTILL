// Explicit colors for wallet screens, independent of the site's light theme.
export function walletSelectorClass(selected) {
  const common = 'border font-semibold disabled:opacity-100 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-indigo-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950';
  return `${common} ${selected
    ? 'border-indigo-200 bg-indigo-300 text-slate-950 hover:bg-indigo-200 hover:text-slate-950'
    : 'border-slate-500 bg-slate-800 text-slate-100 hover:bg-slate-700 hover:text-white'}`;
}
