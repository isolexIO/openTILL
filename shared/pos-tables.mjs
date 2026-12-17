export const tableStatuses = Object.freeze(['available','occupied','reserved','cleaning','inactive']);

export function visibleTable(table, merchantId, locationId) {
  return table?.id && table.merchant_id === merchantId && !table.is_deleted && !table.deleted_at &&
    ![false,0,'false','0'].includes(table.is_active) &&
    (!table.location_id || table.location_id === locationId);
}

export function tableCard(table) {
  const text = value => typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0,100) : '';
  const number = text(table.table_number);
  return {
    id:table.id, table_number:number, name:text(table.name)||('Table '+number).trim(),
    section:text(table.section)||'Main', capacity:Number.isInteger(Number(table.capacity)) ? Number(table.capacity) : 0,
    status:tableStatuses.includes(table.status) ? table.status : table.status == null ? 'available' : 'inactive',
    sort_order:Number(table.sort_order)||0
  };
}
