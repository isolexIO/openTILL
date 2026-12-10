// Batch 74D: read-only pricing schema inventory. Does not print customer/order values.
import 'dotenv/config';
import mysql from 'mysql2/promise';
const pool = mysql.createPool({host:process.env.MYSQL_HOST||'127.0.0.1',port:Number(process.env.MYSQL_PORT||3306),user:process.env.MYSQL_USER,password:process.env.MYSQL_PASSWORD,database:process.env.MYSQL_DATABASE,connectionLimit:2});
const parse = v => {try{return typeof v==='string'?JSON.parse(v):v||{}}catch{return {}}};
const keys = v => v && typeof v==='object' && !Array.isArray(v) ? Object.keys(v).sort() : [];
try {
 const [counts]=await pool.query("SELECT entity_name,COUNT(*) AS n FROM entity_records WHERE entity_name IN ('Product','Merchant','MerchantSettings','Settings','POSSettings','Order','Station','Location','ModifierGroup') GROUP BY entity_name ORDER BY entity_name");
 console.log('ENTITY COUNTS:',JSON.stringify(counts));
 for(const entity of ['Product','Merchant','MerchantSettings','Settings','POSSettings','ModifierGroup','Order']) {
  const [rows]=await pool.query('SELECT record_json FROM entity_records WHERE entity_name=? LIMIT 5',[entity]);
  const records=rows.map(r=>parse(r.record_json));
  console.log(`\n${entity}: top-level fields`,JSON.stringify([...new Set(records.flatMap(keys))].sort()));
  if(entity==='Order') console.log('Order item fields:',JSON.stringify([...new Set(records.flatMap(r=>Array.isArray(r.items)?r.items.slice(0,5).flatMap(keys):[]))].sort()));
  if(entity==='Merchant'||entity.includes('Settings')) for(const field of ['pricing_and_surcharge','payment_gateways','settings','tax']) {
    const found=records.filter(r=>r[field] && typeof r[field]==='object');
    if(found.length) console.log(`${entity}.${field} keys:`,JSON.stringify([...new Set(found.flatMap(r=>keys(r[field])))].sort()));
  }
 }
 console.log('\nREAD ONLY. No order values, merchant IDs, credentials or customer records were printed.');
} catch(err){console.error('Audit failed:',err.code||err.message);process.exitCode=1;} finally {await pool.end()}
