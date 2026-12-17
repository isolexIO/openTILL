import {audit, fail, get, parse, put, transaction} from './workflow-store.js';
import {requireStripeStaffProof} from './stripe-staff-proof.js';
import {tableCard,tableStatuses,visibleTable} from '../shared/pos-tables.mjs';

const validId = value => typeof value==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);

// A register may change service status only. The separate Table Mapping screen
// retains ownership of table configuration, placement and activation.
export async function posDiningTables(pool,req) {
  const b=req.body||{}, mid=b.merchant_id, user=req.user;
  const profile=parse(user?.profile)||{};
  if (!user?.id || user.status!=='active' || !['merchant_owner','merchant_admin','merchant_manager'].includes(user.role) ||
      !validId(mid) || (user.merchant_id||profile.merchant_id||profile.merchantId)!==mid ||
      req.merchantPreview || req.actor || req.merchantContext || req.demoSession || user.is_impersonating || user.demo_session ||
      profile.is_demo || profile.demo_session_id) throw fail(403,'Unlock the matching merchant register to manage tables.');
  const write=b.action==='status';
  const keys=['action','merchant_id','location_id','station_id','staff_proof',...(write?['table_id','status','expected_status']:[])];
  if ((!write && b.action!=='list') || Object.keys(b).some(k=>!keys.includes(k)) ||
      (b.location_id!=null && !validId(b.location_id)) ||
      (write && (!validId(b.table_id) || !tableStatuses.includes(b.status) || !tableStatuses.includes(b.expected_status))))
    throw fail(400,'Choose a table and a valid service status.');
  return transaction(pool,async db=>{
    const cashier=await requireStripeStaffProof(req,{merchantId:mid,stationId:b.station_id,db});
    const station=await get(db,'Station',cashier.stationId);
    const location=station.location_id||b.location_id||null;
    if (station.location_id && b.location_id && station.location_id!==b.location_id)
      throw fail(403,'Open the station assigned to this location.');
    if (location && !station.location_id) {
      const site=await get(db,'Location',location);
      if (!site || site.merchant_id!==mid || site.is_active===false || site.is_deleted)
        throw fail(403,'Select an active merchant location.');
    }
    if (!write) {
      const [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name='RestaurantTable' "+
        "AND BINARY JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=?",[mid]);
      const tables=rows.map(r=>({...parse(r.record_json),id:r.id})).filter(t=>visibleTable(t,mid,location)).map(tableCard);
      return {tables:tables.sort((a,b)=>a.sort_order-b.sort_order||a.name.localeCompare(b.name,undefined,{numeric:true}))};
    }
    const table=await get(db,'RestaurantTable',b.table_id,true);
    if (!visibleTable(table,mid,location) || table.id!==b.table_id) throw fail(404,'This table is unavailable. Refresh the floor.');
    const prior=tableCard(table).status;
    if (prior!==b.expected_status) throw fail(409,'Another register changed this table. Review its latest status.');
    if (prior===b.status) return {table:tableCard(table)};
    const updated=await put(db,'RestaurantTable',{...table,status:b.status},true);
    await audit(db,req,'pos.table.status','RestaurantTable',table.id,{
      merchant_id:mid,employee_id:cashier.employeeId,station_id:cashier.stationId,from:prior,to:b.status
    });
    return {table:tableCard(updated)};
  });
}
