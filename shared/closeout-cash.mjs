// Both the live drawer comparison and the server's saved closeout use minor units.
export function cashCents(value) {
  if (typeof value !== 'string' || !/^(?:\d{1,10}(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(value)) return null;
  const [whole, part = ''] = value.split(/[.,]/);
  return Number(whole) * 100 + Number(part.padEnd(2, '0'));
}

export const usdCash = {
  bill: [10000, 5000, 2000, 1000, 500, 200, 100],
  coin: [100, 50, 25, 10, 5, 1],
};
export const maxCashRows = 40;

// Keep a stable representation even when MySQL reorders JSON object properties.
export function countCash(rows, currency) {
  if (!Array.isArray(rows) || !rows.length || rows.length > maxCashRows) return null;
  const seen = new Set(), breakdown = [];
  let counted = 0;
  for (const row of rows) {
    const {kind, value, quantity} = row || {};
    if (!['bill','coin'].includes(kind) || !Number.isSafeInteger(value) || value < 1 || value > 999999999999 ||
        !Number.isSafeInteger(quantity) || quantity < 0 || quantity > 999999 ||
        (currency === 'USD' && !usdCash[kind].includes(value))) return null;
    const key = kind + '/' + value;
    if (seen.has(key)) return null;
    seen.add(key);
    counted += value * quantity;
    if (!Number.isSafeInteger(counted) || counted > 999999999999) return null;
    if (quantity) breakdown.push({kind, value, quantity});
  }
  breakdown.sort((a,b) => a.kind === b.kind ? b.value - a.value : a.kind === 'bill' ? -1 : 1);
  return {counted, breakdown};
}

export function compareDrawer(netCash, input, currency = 'USD') {
  const opening = cashCents(input?.opening ?? '');
  const added = cashCents(input?.added ?? '0');
  const removed = cashCents(input?.removed ?? '0');
  const byPiece = input != null && Object.hasOwn(input, 'breakdown');
  if (byPiece && Object.hasOwn(input, 'counted')) return null;
  const pieces = byPiece ? countCash(input.breakdown, currency) : null;
  const counted = byPiece ? pieces?.counted ?? null : cashCents(input?.counted ?? '');
  if ([opening, added, removed].includes(null) || !Number.isSafeInteger(netCash)) return null;
  const expected = opening + netCash + added - removed;
  if (!Number.isSafeInteger(expected) || expected < 0) return null;
  return { opening, added, removed, counted, expected, difference: counted == null ? null : counted - expected,
    ...(pieces ? {breakdown:pieces.breakdown} : {}) };
}
