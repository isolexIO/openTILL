// Keep only display fields. A missing heartbeat must never count as online.
export function merchantDevices(rows, merchantId, now = Date.now()) {
  if (!merchantId || !Array.isArray(rows)) return [];
  return rows.filter(row => row?.merchant_id === merchantId && row.id).map(row => {
    const time = Date.parse(row.last_heartbeat || row.updated_date || row.created_date);
    const online = row.status === 'online' && time <= now + 30000 && now - time < 90000;
    return {
      id: row.id, type: row.device_type, name: row.device_name || row.station_name,
      location: row.station_name || row.station_id, status: online ? 'online' : 'offline',
      updatedAt: Number.isFinite(time) ? time : null,
    };
  });
}
