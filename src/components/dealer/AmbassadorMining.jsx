import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import WalletLogin from '@/components/auth/WalletLogin';
import { MapPin } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

const base = '/api/ambassador/mining';
async function api(path = '', body) {
  const token = localStorage.getItem('opentill_access_token') || localStorage.getItem('dealerToken');
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(body && {'Content-Type':'application/json'}) },
    body: body && JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || 'Mining request failed'), {status:res.status});
  return data;
}
const input = 'block w-full mt-1 rounded-md border bg-background px-3 py-2 text-foreground';
function Workspace() {
  const [history,setHistory] = useState([]);
  const [route,setRoute] = useState(null);
  const [location,setLocation] = useState('');
  const [origin,setOrigin] = useState(null);
  const [source,setSource] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const reload = async () => setHistory((await api()).routes);
  useEffect(() => { reload().catch(e=>setError(e.message)); },[]);
  async function run(work) {
    setError(''); setBusy(true);
    try { await work(); } catch(e) { setError(e.message); } finally { setBusy(false); }
  }
  function generate(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    run(async () => {
      const next = await api('',{location,origin,source,category:form.get('category')||'all',radius:Number(form.get('radius')),
        days:Number(form.get('days')),loop:form.has('loop'),includeUnvisited:form.has('includeUnvisited')});
      setRoute(next); await reload();
    });
  }
  function locate() {
    run(async () => {
      if (!navigator.geolocation) throw new Error('Enter a starting address on this device.');
      const pos = await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{timeout:15000}));
      setOrigin({lat:pos.coords.latitude,lon:pos.coords.longitude}); setLocation('');
    });
  }
  return <div className="space-y-5">
    <form onSubmit={generate}><fieldset disabled={busy} className="space-y-3">
      <label className="block">Route mode<select className={input} value={source} onChange={e=>setSource(e.target.value)}>
        <option value="">Mine nearby businesses</option>
        {history.map(r=><option key={r.id} value={r.id}>Remine {new Date(r.created_at).toLocaleString()} ({r.stops} stops)</option>)}
      </select></label>
      <label className="block">Starting city, ZIP code, or address<input className={input} value={location} required={!origin} maxLength={160}
        onChange={e=>{setOrigin(null);setLocation(e.target.value);}} /></label>
      <Button type="button" variant="outline" onClick={locate}>{origin?'Current location selected':'Use my location'}</Button>
      <p className="text-sm text-muted-foreground">Your starting point is used by map services to find businesses and estimate driving times.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        {!source && <label>Business type<select className={input} name="category"><option value="all">All businesses</option><option value="food">Food and drink</option><option value="retail">Retail</option><option value="services">Services</option></select></label>}
        <label>Radius (miles)<input name="radius" className={input} type="number" defaultValue="5" min=".5" max="25" step=".5" required /></label>
        <label>Avoid repeats (days)<input name="days" className={input} type="number" defaultValue="30" min="1" max="365" required /></label>
      </div>
      {source && <label className="block"><input type="checkbox" name="includeUnvisited" /> Include unvisited stops</label>}
      <label className="block"><input type="checkbox" name="loop" defaultChecked /> Return to starting point</label>
      <Button type="submit">{busy?'Working…':'Plan route'}</Button>
    </fieldset></form>
    {error && <p role="alert">{error}</p>}
    {history.length>0 && <label className="block">Saved routes<select className={input} value={route?.id||''} disabled={busy}
      onChange={e=>{const id=e.target.value;if(id)run(async()=>setRoute(await api('/'+id)));}}>
      <option value="">Choose a route</option>{history.map(r=><option key={r.id} value={r.id}>{new Date(r.created_at).toLocaleString()} · {r.stops} stops</option>)}
    </select></label>}
    {route && <RouteStops route={route} busy={busy} updateStop={(action,key)=>run(async()=>setRoute(await api('/'+route.id+'/'+action,{key})))} />}
    <p className="text-xs text-muted-foreground"><a className="underline" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a> · Driving times by OSRM</p>
  </div>;
}
export default function AmbassadorMining() {
  const [open,setOpen]=useState(false);
  return <Card><CardHeader><CardTitle className="flex items-center gap-2"><MapPin aria-hidden="true" /> Mining</CardTitle></CardHeader>
    <CardContent className="space-y-4"><p>Find up to 10 nearby businesses, plan field visits, and revisit saved routes.</p>
      <Button variant={open?'outline':'default'} aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'Close Mining':'Open Mining'}</Button>
      {open && <Workspace />}</CardContent></Card>;
}

function RouteStops({route,busy,updateStop}) {
  return <section aria-label="Your route"><h3 className="font-semibold">{route.stops.length} stops · {Math.round(route.seconds/60)} min driving · {(route.meters/1609.344).toFixed(1)} mi</h3>
      <SendToPhone key={route.id} id={route.id} />
      <ol className="list-decimal space-y-3 pl-6 mt-3">{route.stops.map(s=><li key={s.business_key}><strong>{s.name}</strong>
        <p>{s.address}</p><div className="flex flex-wrap items-center gap-3"><a className="underline" target="_blank" rel="noopener noreferrer" href={'https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(s.lat+','+s.lon)}>Directions</a>
        <Button size="sm" variant="outline" disabled={busy||!!s.visited} onClick={()=>updateStop('visit',s.business_key)}>{s.visited?'Visited':'Mark visited'}</Button>
        <Button size="sm" disabled={busy||!!s.lead_id} onClick={()=>updateStop('lead',s.business_key)}>{s.lead_id?'Added to Leads':'Add lead'}</Button></div></li>)}</ol></section>;
}

function SendToPhone({id}) {
  const [open,setOpen] = useState(false);
  const [qr,setQr] = useState('');
  const [message,setMessage] = useState('');
  const url = new URL('/DealerDashboard',window.location.origin);
  url.searchParams.set('miningRoute',id);
  const link = url.href;
  useEffect(()=>{
    if (!open) return;
    let active = true;
    QRCode.toDataURL(link,{width:224,margin:4}).then(image=>{if(active)setQr(image);}).catch(()=>{});
    return ()=>{active=false;};
  },[open,link]);
  async function copy() {
    try { await navigator.clipboard.writeText(link); setMessage('Route link copied.'); }
    catch { setMessage('Select and copy the route link below.'); }
  }
  return <div className="my-3 space-y-3">
    <Button type="button" variant="outline" aria-expanded={open} onClick={()=>setOpen(!open)}>Send to phone</Button>
    {open && <div className="rounded-lg border p-4 space-y-3">
      <p>Scan with your phone camera or text yourself the link. Open it with the same ambassador account.</p>
      {qr && <img src={qr} width="224" height="224" alt="Scan to open this Mining route on your phone" />}
      <div className="flex flex-wrap gap-2">
        <Button asChild><a href={'sms:'+(/iPhone|iPad|iPod/.test(navigator.userAgent)?'&':'?')+'body='+encodeURIComponent('My openTILL Mining route: '+link)}>Text route</a></Button>
        <Button type="button" variant="outline" onClick={copy}>Copy link</Button>
        {navigator.share && <Button type="button" variant="outline" onClick={async()=>{
          try {await navigator.share({title:'openTILL Mining route',url:link});}
          catch(e){if(e.name!=='AbortError')setMessage('Use Text route or Copy link to share.');}
        }}>Share</Button>}
      </div>
      <input className={input} aria-label="Private route link" value={link} readOnly onFocus={e=>e.target.select()} />
      <p role="status">{message}</p>
    </div>}
  </div>;
}

export function PhoneMiningRoute({id}) {
  const [route,setRoute] = useState(null);
  const [error,setError] = useState('');
  const [signIn,setSignIn] = useState(false);
  const [busy,setBusy] = useState(false);
  const [attempt,setAttempt] = useState(0);
  useEffect(()=>{
    let active=true;
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
      setError('Invalid route link.'); return;
    }
    setError(''); setSignIn(false);
    api('/'+id).then(r=>{if(active)setRoute(r);}).catch(e=>{
      if(!active)return;
      if(e.status===401)setSignIn(true);
      else setError(e.status===404?'Route unavailable for this account.':e.message);
    });
    return ()=>{active=false;};
  },[id,attempt]);
  async function updateStop(action,key) {
    setBusy(true); setError('');
    try {setRoute(await api('/'+id+'/'+action,{key}));}
    catch(e){if(e.status===401){setRoute(null);setSignIn(true);}else setError(e.message);}
    finally {setBusy(false);}
  }
  return <main className="max-w-xl mx-auto px-4 py-8 space-y-4"><h1 className="text-2xl font-bold">Mining route</h1>
    {error && <p role="alert">{error}</p>}
    {signIn && <><p>Sign in with the ambassador account that saved this route.</p><WalletLogin onSuccess={()=>{
      window.history.replaceState(null,'','/DealerDashboard?miningRoute='+id);
      setAttempt(n=>n+1);
    }} /></>}
    {route && <RouteStops route={route} busy={busy} updateStop={updateStop}/>}
    {!route&&!error&&!signIn && <p role="status">Opening your route…</p>}
    <a href="/DealerDashboard" className="underline">Ambassador dashboard</a>
  </main>;
}
