// Registered station IDs are used for orders, device sessions and cashier
// authorization. Never invent an ID or switch a stale explicit link to a new till.
export function selectMerchantStation(stations, merchantId, requestedId, savedId) {
  if (!merchantId || !Array.isArray(stations)) return null;
  const own = stations.filter(s => s?.id && s.merchant_id === merchantId);
  const selected = requestedId || savedId;
  if (selected) {
    const matched = own.filter(s => s.id === selected || s.station_id === selected);
    if (matched.length) return matched.length === 1 && matched[0].is_active === true ? matched[0] : null;
    // Older clients saved timestamp placeholders even when no station existed.
    if (requestedId || !/^STATION-\d{13}$/.test(selected)) return null;
  }
  const active = own.filter(s => s.is_active === true);
  return active.length === 1 ? active[0] : null;
}
