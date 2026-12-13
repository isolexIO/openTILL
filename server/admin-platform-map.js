import {locationId} from './signup-location.js';
import {assertInsightsAdmin} from './admin-insights.js';
import {parse, fail, transaction, audit} from './workflow-store.js';
import {mapCountries, mapPlace, recordedMapPlace, searchMapCities, normalizedPlace} from './admin-map-geography.js';

const ENTITIES = ['Merchant','Ambassador','Builder','Customer'];
export const MAP_ROLES = Object.freeze([
  {id:'merchants',label:'Merchants',color:'#38bdf8'}, {id:'ambassadors',label:'Ambassadors',color:'#fbbf24'},
  {id:'builders',label:'Builders',color:'#a78bfa'}, {id:'customers',label:'Customers',color:'#34d399'},
  {id:'staff',label:'Staff',color:'#fb923c'}, {id:'drivers',label:'Drivers',color:'#f472b6'},
  {id:'administrators',label:'Administrators',color:'#cbd5e1'}, {id:'other',label:'Other accounts',color:'#22d3ee'},
]);
const roleOf = role => ({merchant_owner:'merchants',ambassador:'ambassadors',dealer_admin:'ambassadors',builder:'builders',customer:'customers',merchant_admin:'staff',merchant_manager:'staff',staff:'staff',employee:'staff',cashier:'staff',manager:'staff',kitchen:'staff',dealer_staff:'staff',driver:'drivers',delivery:'drivers',super_admin:'administrators',root_admin:'administrators',admin:'administrators'})[role] || 'other';
const entityRole = {Merchant:'merchants',Ambassador:'ambassadors',Builder:'builders',Customer:'customers'};
const truthy = value => value !== undefined && value !== null && value !== false && value !== 0 && value !== '' && value !== 'false' && value !== '0';
const usable = record => record && !['is_demo','demo_session','demo_session_id','is_deleted','deleted_at','deleted_date'].some(key => truthy(record[key])) && !['inactive','disabled','deleted','archived','suspended'].includes(String(record.status || '').toLowerCase());
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const body = (req, keys) => {if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).some(key => !keys.includes(key))) throw fail(400,'Unsupported map request');return req.body;};
export function assertMapAdmin(req) {
  assertInsightsAdmin(req);
  if (!['super_admin','root_admin'].includes(req.user.role)) throw fail(403,'Super Admin permission is required for the platform map');
}

// SQL projects only identity bindings, operational labels and coarse fields.
// Full profile JSON, emails, street addresses, IPs, GPS and wallet data are never
// loaded for this map. No country is inferred from currency, language or IP.
const fields = ['user_id','merchant_id','status','is_demo','demo_session','demo_session_id','is_deleted','deleted_at','deleted_date','country','business_country','city','state','region','business_name','display_name','name','full_name'];
const projection = column => `JSON_OBJECT(${[
  ...fields.map(key => `'${key}',JSON_EXTRACT(${column},'$.${key}')`),
  ...['country','city','state'].flatMap(key => [`'address_${key}',JSON_EXTRACT(${column},'$.address.${key}')`,`'location_${key}',JSON_EXTRACT(${column},'$.location.${key}')`]),
  `'profile_merchant',JSON_EXTRACT(${column},'$.merchant_id')`, `'profile_merchant_alt',JSON_EXTRACT(${column},'$.merchantId')`,
  `'profile_ambassador',JSON_EXTRACT(${column},'$.ambassador_id')`, `'profile_dealer',JSON_EXTRACT(${column},'$.dealer_id')`, `'profile_builder',JSON_EXTRACT(${column},'$.builder_id')`, `'profile_customer',JSON_EXTRACT(${column},'$.customer_id')`,
].join(',')})`;
export const MAP_USERS_SQL = `SELECT id,name,role,status,${projection('profile')} AS data FROM users WHERE id>? ORDER BY id LIMIT 1000`;
// An authenticated portal binding can join a PIN-created customer to a later
// wallet signup. Compare exact IDs across the two legacy database collations.
export const MAP_ENTITIES_SQL = `SELECT e.entity_name,e.id,${projection('e.record_json')} AS data,
  link.user_id AS portal_user,link.merchant_id AS portal_merchant
  FROM entity_records e LEFT JOIN customer_portal_wallet_links link
  ON e.entity_name='Customer' AND link.customer_id=BINARY e.id
  WHERE e.entity_name IN ('Merchant','Ambassador','Builder','Customer')
  AND (e.entity_name>? OR (e.entity_name=? AND e.id>?)) ORDER BY e.entity_name,e.id LIMIT 1000`;
export const MAP_LOCATIONS_SQL = "SELECT id,record_json FROM entity_records WHERE entity_name='AdminMapLocation' AND id>? ORDER BY id LIMIT 1000";
async function pages(db, sql, entityCursor = false) {
  const output = []; let id = '', entity = '';
  for (let page = 0; page < 100; page++) {
    const [rows] = await db.query({sql,timeout:8000}, entityCursor ? [entity,entity,id] : [id]);
    if (!Array.isArray(rows)) throw fail(503,'Map data is unavailable');
    output.push(...rows);
    if (rows.length < 1000) return output;
    const last = rows.at(-1); id = last.id; entity = last.entity_name || '';
  }
  throw fail(503,'Map data exceeds the current snapshot limit; no partial counts are shown');
}

export function buildMapSubjects(users, records) {
  const allUsers = new Map(users.map(user => [user.id,user]));
  const subjects = new Map(), relationOwners = new Map();
  const demoMerchants = new Set(records.filter(row => row.entity_name === 'Merchant' && !usable(parse(row.data))).map(row => row.id));
  for (const user of users) {
    const profile = parse(user.data);
    if (user.status !== 'active' || !usable(profile) || demoMerchants.has(profile.profile_merchant || profile.profile_merchant_alt)) continue;
    const subject = {key:'user:'+user.id,type:roleOf(user.role),label:String(user.name || 'Account'),locations:[profile],linked:true};
    subjects.set(subject.key,subject);
    const associations = [['Merchant',profile.profile_merchant || profile.profile_merchant_alt],['Ambassador',profile.profile_ambassador || profile.profile_dealer],['Builder',profile.profile_builder],['Customer',profile.profile_customer]];
    for (const [entity,id] of associations) if (id && entityRole[entity] === subject.type) {
      const key=entity+':'+id;relationOwners.set(key,[...(relationOwners.get(key)||[]),subject.key]);
    }
  }
  for (const row of records) {
    if (!ENTITIES.includes(row.entity_name) || !validId(row.id)) continue;
    const record = parse(row.data);
    if (!usable(record) || demoMerchants.has(record.merchant_id)) continue;
    const portalUser = row.entity_name === 'Customer' && row.portal_user && allUsers.get(row.portal_user);
    const verifiedLink = portalUser?.role === 'customer' &&
      (record.merchant_id || null) === (row.portal_merchant || null);
    const linkedUser = verifiedLink ? portalUser : record.user_id && allUsers.get(record.user_id);
    // A profile attached to an inactive/demo account cannot become an orphan pin.
    if (linkedUser && !subjects.has('user:'+linkedUser.id)) continue;
    const relations = relationOwners.get(row.entity_name+':'+row.id) || [];
    const key = linkedUser ? 'user:'+linkedUser.id : relations.length === 1 ? relations[0] : row.entity_name+':'+row.id;
    let subject = subjects.get(key);
    if (!subject) {
      subject = {key,type:entityRole[row.entity_name],label:String(record.business_name || record.display_name || record.full_name || record.name || row.entity_name+' profile'),locations:[],linked:false};
      subjects.set(key,subject);
    }
    if (verifiedLink) subject.portalKey = 'Customer:' + row.id;
    subject.locations.push(record);
  }
  return [...subjects.values()];
}
function mapEntry(subject, overrides) {
  const primary = overrides.get(subject.key);
  const prior = subject.portalKey && overrides.get(subject.portalKey);
  // Keep a manual correction (including "unknown") ahead of a signup choice.
  if (primary && primary.source !== 'signup') return primary;
  if (prior && prior.source !== 'signup') return prior;
  return primary || prior;
}
function selectedLocation(subject, overrides) {
  const override = mapEntry(subject, overrides);
  if (override) return override.country ? mapPlace(override.country, override.city_id) : null;
  const places = subject.locations.map(recordedMapPlace).filter(Boolean);
  const countries = new Set(places.map(place => place.country_code));
  if (countries.size !== 1) return null;
  const cities = [...new Map(places.filter(place => place.precision === 'city').map(place => [place.key,place])).values()];
  return cities.length === 1 ? cities[0] : mapPlace(places[0].country_code);
}
function overridesMap(rows) {
  const result = new Map();
  for (const row of rows) {
    const record=parse(row.record_json);
    if (typeof record.subject !== 'string' || row.id !== locationId(record.subject)) continue;
    result.set(record.subject,record);
  }
  return result;
}
export function mapSnapshot(subjects, overrides = new Map(), now = Date.now()) {
  const roleCounts = new Map(MAP_ROLES.map(role => [role.id,{...role,total:0,mapped:0,unknown:0}]));
  const markers = new Map(); let linked=0, unlinked=0;
  for (const subject of subjects) {
    const count=roleCounts.get(subject.type);if(!count)continue;
    count.total++; subject.linked ? linked++ : unlinked++;
    const location=selectedLocation(subject,overrides);
    if (!location) {count.unknown++;continue;}
    count.mapped++;
    let marker=markers.get(location.key);
    if(!marker){marker={...location,total:0,roles:{}};markers.set(location.key,marker);}
    marker.total++;marker.roles[subject.type]=(marker.roles[subject.type]||0)+1;
  }
  const roles=[...roleCounts.values()],total=roles.reduce((sum,role)=>sum+role.total,0),mapped=roles.reduce((sum,role)=>sum+role.mapped,0);
  return {success:true,checked_at:new Date(now).toISOString(),total,mapped,unknown:total-mapped,linked_accounts:linked,unlinked_profiles:unlinked,roles,markers:[...markers.values()].sort((a,b)=>b.total-a.total||a.key.localeCompare(b.key))};
}

export function createAdminPlatformMapService({db,now=Date.now}={}) {
  async function load() {
    try {
      const [users,records,locations]=await Promise.all([pages(db,MAP_USERS_SQL),pages(db,MAP_ENTITIES_SQL,true),pages(db,MAP_LOCATIONS_SQL)]);
      return {subjects:buildMapSubjects(users,records),overrides:overridesMap(locations)};
    } catch {throw fail(503,'Platform locations could not be checked. No partial map counts are shown.');}
  }
  async function snapshot(req) {assertMapAdmin(req);body(req,[]);const data=await load();return mapSnapshot(data.subjects,data.overrides,now());}
  async function accounts(req) {
    assertMapAdmin(req);const input=body(req,['query']);
    if(typeof input.query!=='string'||input.query.length>100)throw fail(400,'Enter a short account name');
    const {subjects,overrides}=await load(),query=normalizedPlace(input.query);
    const matches=subjects.filter(subject=>!query||normalizedPlace(subject.label).includes(query)).sort((a,b)=>a.label.localeCompare(b.label));
    return {success:true,total_matches:matches.length,items:matches.slice(0,30).map(subject=>{
      const entry=mapEntry(subject,overrides),location=selectedLocation(subject,overrides);
      return {
        key:subject.key,label:subject.label.slice(0,160),type:subject.type,
        // The editor writes to the current account even when displaying a
        // customer's pre-link location. Check the revision of that target.
        version:Number(overrides.get(subject.key)?.version||0),
        location:location?{country:location.country_code,city_id:location.precision==='city'?location.key:null,label:[location.city,location.region,location.country].filter(Boolean).join(', ')}:null,
        source:entry?.source==='signup'?'signup':entry?'admin_entry':location?'existing_profile':'unknown'
      };
    })};
  }
  async function places(req) {
    assertMapAdmin(req);const input=body(req,['country','query']);
    if(input.country===undefined)return {success:true,countries:mapCountries.map(({code,name})=>({code,name}))};
    if(typeof input.country!=='string'||typeof input.query!=='string'||input.query.length>100)throw fail(400,'Choose a country and enter a city name');
    return {success:true,cities:searchMapCities(input.country,input.query)};
  }
  async function saveLocation(req) {
    assertMapAdmin(req);const input=body(req,['subject','country','city_id','expected_version']);
    if(typeof input.subject!=='string'||input.subject.length>120||!Number.isSafeInteger(input.expected_version)||input.expected_version<0)throw fail(400,'Choose an account and reload its location before saving');
    if(input.country!==null && (typeof input.country!=='string'||!mapPlace(input.country,input.city_id)))throw fail(400,'Choose a supported country and city from the list');
    if(input.country===null&&input.city_id!==null)throw fail(400,'Unknown locations cannot have a city');
    const {subjects}=await load(),subject=subjects.find(value=>value.key===input.subject);
    if(!subject)throw fail(404,'Current account or profile not found');
    return transaction(db,async conn=>{
      const [kind,id]=subject.key.split(':');
      // Verify that the account still exists under its original identity before
      // saving. This never writes to users, roles, permissions or profile fields.
      let target;
      if(kind==='user'){const [[row]]=await conn.query(`SELECT id,status,${projection('profile')} AS data FROM users WHERE id=? FOR UPDATE`,[id]);target=row?.status==='active'&&usable(parse(row.data));}
      else {const [[row]]=await conn.query(`SELECT id,${projection('record_json')} AS data FROM entity_records WHERE entity_name=? AND id=? FOR UPDATE`,[kind,id]);target=Boolean(row)&&usable(parse(row.data));}
      if(!target)throw fail(409,'The account changed or is unavailable. Refresh before saving');
      const recordId=locationId(subject.key),[[old]]=await conn.query("SELECT record_json FROM entity_records WHERE entity_name='AdminMapLocation' AND id=? FOR UPDATE",[recordId]);
      const previous=old?parse(old.record_json):null,version=Number(previous?.version||0);
      if(!Number.isSafeInteger(version)||version!==input.expected_version)throw fail(409,'This location was changed by another administrator. Reload before saving');
      const record={id:recordId,subject:subject.key,country:input.country,city_id:input.city_id||null,version:version+1,source:'administrator_coarse_entry',updated_by:req.user.id,updated_at:new Date(now()).toISOString()};
      if(old)await conn.query("UPDATE entity_records SET record_json=?,updated_at=CURRENT_TIMESTAMP WHERE entity_name='AdminMapLocation' AND id=?",[JSON.stringify(record),recordId]);
      else await conn.query('INSERT INTO entity_records (entity_name,id,record_json) VALUES (?,?,?)',['AdminMapLocation',recordId,JSON.stringify(record)]);
      await audit(conn,req,'admin.map.location.updated','AdminMapLocation',recordId,{subject:subject.key,country:record.country,city_id:record.city_id,version:record.version});
      return {success:true,version:record.version};
    });
  }
  return {snapshot,accounts,places,saveLocation};
}
