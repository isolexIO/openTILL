import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {contactKeys} from './intent-business.js';

import {mapCities} from './admin-map-geography.js';
import {distance} from './lead-distribution.js';
const digest=s=>createHash('sha256').update(s).digest('hex');
const clean=s=>typeof s==='string'?s.replace(/[\x00-\x1f<>]/g,' ').trim().slice(0,140):'';
export function prospect(stop,city,date,kind,country_code){
 const business_name=clean(stop.name),phone=clean(stop.phone).split(/[;,]/)[0].trim();
 if(!['food','retail'].includes(stop.category)||business_name.length<2||!/\p{L}/u.test(business_name)||/^(unnamed|unknown|n\/a|none|test|vacant|closed)$/i.test(business_name)||
   !/^\+?[-. ()0-9]{8,28}$/.test(phone)||(['US','CA'].includes(country_code)&&!/^1?[2-9]\d{2}[2-9]\d{6}$/.test(phone.replace(/\D/g,'')))||!contactKeys({phone}).length)return null;
 const business_type=stop.category==='food'?'restaurant':'retail';
 const key=digest('listing:'+contactKeys({phone})[0]);
 return {topic:-parseInt(key.slice(0,12),16)-1,author:'listing-'+key,prospect_only:true,
  reason:'Public business prospect',need:'Public '+business_type+' listing · POS interest unconfirmed',date,
  business:{business_name,phone,country_code,latitude:stop.lat,longitude:stop.lon,address:[clean(stop.address),city].filter(Boolean).join(', '),business_type,
   contact_source:kind==='city'?'NYC Open Data · DOHMH':'OpenStreetMap contributors'}};
}
async function mine({lat,lon,category,places}){
 return new Promise((resolve,reject)=>{
  const child=execFile('/usr/local/php7.4/bin/php',[fileURLToPath(new URL('./mining-worker.php',import.meta.url))],
   {timeout:95000,maxBuffer:1024*1024},(err,stdout)=>{
    if(err)return reject(Error('Mining service unavailable'));
    try{resolve(JSON.parse(stdout).route?.stops||[]);}catch{reject(Error('Mining service returned no route'));}
   });
  child.stdin.on('error',()=>{});
  child.stdin.end(JSON.stringify({origin:{lat,lon},category,places,loop:false,radius:25,recent:[]}));
 });
}
// Request only public restaurant listing fields. Ignore closed businesses and duplicate inspection rows.
export async function cityListings(now=Date.now()){
 const u=new URL('https://data.cityofnewyork.us/resource/43nn-pn8j.json');
 u.search=new URLSearchParams({'$select':'camis,dba,phone,building,street,boro,zipcode,latitude,longitude,inspection_date,action',
  '$where':'phone IS NOT NULL AND dba IS NOT NULL AND latitude IS NOT NULL AND longitude IS NOT NULL',
  '$order':'inspection_date DESC,camis','$limit':'1000'}).toString();
 const r=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(14000),headers:{'User-Agent':'openTILL-Intent/2.0 (+https://main.opentill.io/Contact)'}});
 if(!r.ok)throw Error('Directory unavailable');
 const rows=await r.json(),seen=new Set(),out=[];
 for(const x of rows){
  if(!x.camis||seen.has(x.camis))continue;
  seen.add(x.camis);
  const at=Date.parse(x.inspection_date),lat=Number(x.latitude),lon=Number(x.longitude);
  if(!(lat>40.4&&lat<41&&lon< -73.6&&lon> -74.3)||!Number.isFinite(at)||at>now+86400000||now-at>365*86400000||
   !x.action||/closed|closure|not re-opened/i.test(x.action))continue;
  const street=[x.building,x.street].map(clean).join(' ').trim();
  out.push({lat,lon,name:clean(x.dba),category:'food',city:clean(x.boro),address:[street,clean(x.boro)].filter(Boolean).join(', '),street,
   business_key:'nyc:'+x.camis,phone:clean(x.phone)});
 }
 return out;
}
export async function* publicProspects(usedAuthors,usedTopics,waiting,{lookup=mine,city=cityListings,now=Date.now()}={}){
 const date=new Date(now).toISOString().slice(0,10),slot=Math.floor(now/3600000);
 const keep=item=>item&&!usedAuthors.has(item.author)&&!usedTopics.has(item.topic);
 const cities=new Set();
 for(const {place} of [...waiting]){
  if(!place||cities.has(place.key)||!waiting.some(w=>w.place?.country_code===place.country_code))continue;
  cities.add(place.key);
  const points=mapCities.filter(c=>c.country===place.country_code).map(c=>({...c,country_code:c.country})).sort((a,b)=>distance(place,a)-distance(place,b));
  // The map worker uses a local discovery radius. Routing itself has no distance cutoff.
  const other=points[1+slot%Math.min(18,Math.max(1,points.length-1))];
  for(const [i,p] of [place,other].entries()){
   if(!p)continue;
   const lat=p.latitude,lon=p.longitude;
   const stops=await lookup({lat,lon,category:(slot+i)%2?'food':'retail'}).catch(()=>[]);
   for(const stop of stops){
    const x={country_code:place.country_code,latitude:stop.lat,longitude:stop.lon};
    if(!Number.isFinite(distance(x,place)))continue;
    // Reject border ambiguity rather than infer a country from a phone prefix.
    let near=null,best=Infinity;
    for(const c of mapCities){
     const d=distance(x,{country_code:x.country_code,latitude:c.latitude,longitude:c.longitude});
     if(d<best){near=c;best=d;}
    }
    if(!near||near.country!==place.country_code)continue;
    const row=prospect(stop,[stop.city||near.name,near.region,near.country].filter(Boolean).join(', '),date,'map',near.country);
    if(keep(row))yield row;
   }
  }
 }
 if(!waiting.some(w=>w.place?.country_code==='US'))return;
 const listings=(await city(now).catch(()=>[])).filter(s=>keep(prospect(s,'NY, US',date,'city','US')));
 // Run directory matches through the same CRM suppression checks as map results.
 for(let i=0;i<listings.length;i+=70){
  const approved=await lookup({lat:40.742,lon:-73.982,category:'food',places:listings.slice(i,i+70)}).catch(()=>[]);
  for(const stop of approved){
   const row=prospect(stop,'NY, US',date,'city','US');
   if(keep(row))yield row;
  }
 }
}
