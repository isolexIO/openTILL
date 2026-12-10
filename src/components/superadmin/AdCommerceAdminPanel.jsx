import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {Switch} from '@/components/ui/switch';
import {adCommerceRequest} from '@/lib/adCommerceApi';
import {AD_IMAGE_GUIDANCE} from '@/components/advertising/AdImageGuide';
import {adCampaignPlacements} from '../../../shared/ad-commerce-policy.js';

const pretty=value=>String(value||'').replace(/_/g,' ');
const purchasedPrice=value=>value!==undefined&&value!==null&&value!==''?`$${value} USD`:'Not quoted yet';
const scheduleDate=value=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString():'Not scheduled';

function PlacementCreative({creative,title,label}) {
  const [dimensions,setDimensions]=useState(null),[failed,setFailed]=useState(false);
  const recommendation=AD_IMAGE_GUIDANCE[creative.placement];
  const hasMedia=!!creative.content_url&&['image','video'].includes(creative.type);
  return <section aria-label={`${label} creative review`} className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h6 className="font-semibold text-slate-900">{label}</h6>
      <span className="rounded-full bg-white px-2 py-1 text-xs font-medium capitalize text-slate-600">{hasMedia?creative.type:'Missing media'}</span>
    </div>
    <div className="flex aspect-[3/1] min-h-[140px] w-full min-w-0 max-w-full items-center justify-center overflow-hidden rounded-lg bg-slate-950">
      {!hasMedia||failed?<p role="status" className="p-4 text-sm text-slate-200">Media preview unavailable. Review the uploaded file before approving.</p>:creative.type==='image'?<img src={creative.content_url} alt={`${title} — ${label}`} className="h-full w-full object-contain" onLoad={event=>setDimensions([event.currentTarget.naturalWidth,event.currentTarget.naturalHeight])} onError={()=>setFailed(true)}/>:<video src={creative.content_url} controls muted playsInline preload="metadata" aria-label={`${title} — ${label} video`} className="h-full w-full object-contain" onLoadedMetadata={event=>setDimensions([event.currentTarget.videoWidth,event.currentTarget.videoHeight])} onError={()=>setFailed(true)}/>}
    </div>
    <div className="space-y-1 text-xs leading-relaxed text-slate-600">
      {dimensions?.every(value=>value>0)&&<p>Uploaded media: {dimensions[0]} × {dimensions[1]} px</p>}
      {recommendation&&<p>Recommended image: {recommendation.size} px · 3:1</p>}
      {hasMedia&&<a href={creative.content_url} target="_blank" rel="noopener noreferrer" className="inline-block font-medium text-indigo-700 underline">Open {label} {creative.type} in full</a>}
    </div>
    <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-x-3 gap-y-2 text-sm">
      <dt className="text-slate-600">Purchased price</dt><dd className="break-words font-medium text-slate-900">{purchasedPrice(creative.usd_amount)}</dd>
      <dt className="text-slate-600">Duration</dt><dd className="text-slate-800">{creative.duration_days?`${creative.duration_days} days`:'Not quoted yet'}</dd>
      {creative.schedule_start&&<><dt className="text-slate-600">Starts</dt><dd className="text-slate-800">{scheduleDate(creative.schedule_start)}</dd></>}
      {creative.schedule_end&&<><dt className="text-slate-600">Ends</dt><dd className="text-slate-800">{scheduleDate(creative.schedule_end)}</dd></>}
    </dl>
  </section>;
}

function CampaignPlacements({campaign,placements}) {
  const creatives=adCampaignPlacements(campaign);
  return <div className="space-y-3">
    <p className="text-sm font-semibold text-slate-800">{creatives.length} {creatives.length===1?'placement':'placements'} to review</p>
    {creatives.map(creative=><PlacementCreative key={`${creative.placement}:${creative.media_id||''}:${campaign.revision}`} creative={creative} title={campaign.title} label={placements.find(placement=>placement.id===creative.placement)?.label||pretty(creative.placement)}/>)}
  </div>;
}
export default function AdCommerceAdminPanel(){
  const [campaigns,setCampaigns]=useState([]),[placements,setPlacements]=useState([]),[notes,setNotes]=useState({});
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(''),[message,setMessage]=useState(''),[filter,setFilter]=useState('pending_review');
  const load=async()=>{setLoading(true);try{const result=await adCommerceRequest('/api/ads/admin/overview',{});setCampaigns(result.campaigns||[]);setPlacements(result.placements||[]);}catch(error){setMessage(error.message);}finally{setLoading(false);}};
  useEffect(()=>{load();},[]);
  async function saveRates(){setBusy('rates');setMessage('');try{const result=await adCommerceRequest('/api/ads/admin/rates',{placements:placements.map(({id,enabled,usd_price,duration_days})=>({id,enabled,usd_price,duration_days:Number(duration_days)}))});setPlacements(result.placements);setMessage('Ad-space prices saved. Payments use the current DUC conversion rate.');}catch(error){setMessage(error.message);}finally{setBusy('');}}
  async function review(campaign,decision){if(decision==='request_changes'&&!notes[campaign.id]?.trim()){setMessage('Add a reason or instructions for the advertiser before requesting changes.');return;}setBusy(campaign.id);setMessage('');try{await adCommerceRequest(`/api/ads/admin/${encodeURIComponent(campaign.id)}/review`,{decision,note:notes[campaign.id]||'',expected_revision:campaign.revision});await load();setMessage(decision==='approve'?'Campaign approved for all purchased placements.':decision==='pause'?'Campaign paused across all placements.':'Changes requested. All placements stay hidden until final approval.');}catch(error){setMessage(error.message);}finally{setBusy('');}}
  const visible=campaigns.filter(c=>filter==='all'||c.status===filter);
  return <section aria-label="Paid advertising management" className="space-y-5 rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-xl font-bold text-slate-900">Ad-space purchases & approval</h3><p className="mt-1 text-sm text-slate-600">Users can purchase several placements in one DUC payment and upload different media for each. Review every placement before giving final approval.</p></div><Button variant="outline" disabled={loading||!!busy} onClick={load}>Refresh</Button></div>
    <div className="space-y-3 rounded-xl border bg-white p-4"><h4 className="font-semibold text-slate-900">Placement prices</h4><p className="text-sm text-slate-600">Set the USD price and campaign length for each placement, then enable purchases. Rotation is shared; this does not promise a fixed number of views.</p>
      {placements.map((placement,index)=><div key={placement.id} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_130px_100px_auto] sm:items-end"><div><p className="font-medium text-slate-900">{placement.label}</p><p className="text-xs text-slate-500">{placement.description}</p></div><label className="text-sm text-slate-700">Price (USD)<Input aria-label={`${placement.label} price in USD`} type="number" min="0.01" step="0.01" value={placement.usd_price??''} disabled={!!busy} onChange={event=>setPlacements(old=>old.map((item,i)=>i===index?{...item,usd_price:event.target.value}:item))}/></label><label className="text-sm text-slate-700">Days<Input aria-label={`${placement.label} campaign days`} type="number" min="1" max="365" step="1" value={placement.duration_days??30} disabled={!!busy} onChange={event=>setPlacements(old=>old.map((item,i)=>i===index?{...item,duration_days:event.target.value}:item))}/></label><label className="flex items-center gap-2 py-2 text-sm text-slate-700"><Switch aria-label={`Enable ${placement.label} purchases`} checked={placement.enabled===true} disabled={!!busy} onCheckedChange={enabled=>setPlacements(old=>old.map((item,i)=>i===index?{...item,enabled}:item))}/>Enabled</label></div>)}
      <Button disabled={loading||!!busy||!placements.length} onClick={saveRates}>{busy==='rates'?'Saving…':'Save placement prices'}</Button>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3"><h4 className="font-semibold text-slate-900">Campaign review</h4><label className="text-sm text-slate-700">Show <select aria-label="Campaign status filter" value={filter} onChange={event=>setFilter(event.target.value)} className="ml-2 rounded-md border bg-white p-2"><option value="pending_review">Awaiting approval</option><option value="changes_requested">Changes requested</option><option value="approved">Approved</option><option value="paused">Paused</option><option value="all">All campaigns</option></select></label></div>
    {message&&<p role="status" className="rounded-lg border border-indigo-200 bg-white p-3 text-sm text-slate-800">{message}</p>}
    {loading?<p className="text-sm text-slate-600">Loading ad-space purchases…</p>:!visible.length?<p className="rounded-lg border border-dashed p-5 text-center text-sm text-slate-600">No campaigns in this view.</p>:<div className="grid items-start gap-4 lg:grid-cols-2">{visible.map(campaign=><article key={campaign.id} className="min-w-0 space-y-4 rounded-xl border bg-white p-4">
      <div><h5 className="font-semibold text-slate-900">{campaign.title}</h5><p className="break-all text-xs text-slate-500">Campaign {campaign.id}</p></div>
      <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-2 text-sm"><dt className="text-slate-500">Review</dt><dd className="capitalize">{pretty(campaign.status)}</dd><dt className="text-slate-500">Payment</dt><dd className="capitalize">{pretty(campaign.payment_status)}</dd><dt className="text-slate-500">Total purchase</dt><dd className="break-words font-medium text-slate-900">{campaign.amount_duc?`${campaign.amount_duc} DUC · `:''}{purchasedPrice(campaign.usd_amount)}</dd></dl>
      <CampaignPlacements campaign={campaign} placements={placements}/>
      <p className="rounded-lg border border-indigo-100 bg-indigo-50 p-3 text-sm leading-relaxed text-indigo-900">Approval covers every placement and its uploaded media in this revision. Each placement runs for its purchased duration. Pausing or requesting changes hides the entire campaign.</p>
      {campaign.link_url&&<a href={campaign.link_url} target="_blank" rel="noopener noreferrer" className="block break-all text-sm text-indigo-700 underline">Review destination: {campaign.link_url}</a>}
      {campaign.review_note&&<p className="rounded bg-amber-50 p-2 text-sm text-amber-900">{campaign.review_note}</p>}
      <label className="block text-sm text-slate-700">Review note<Textarea value={notes[campaign.id]||''} onChange={event=>setNotes(old=>({...old,[campaign.id]:event.target.value}))} maxLength={1000} placeholder="Feedback for the advertiser" disabled={!!busy}/></label>
      <div className="flex flex-wrap gap-2">{['pending_review','paused'].includes(campaign.status)&&campaign.payment_status==='paid'&&<Button disabled={!!busy} onClick={()=>review(campaign,'approve')}>{adCampaignPlacements(campaign).length>1?'Approve all placements':'Approve & publish'}</Button>}{['pending_review','approved','paused'].includes(campaign.status)&&campaign.payment_status==='paid'&&<Button variant="outline" disabled={!!busy} onClick={()=>review(campaign,'request_changes')}>Request changes</Button>}{campaign.status==='approved'&&<Button variant="outline" disabled={!!busy} onClick={()=>review(campaign,'pause')}>Pause campaign</Button>}</div>
      {campaign.status==='pending_review'&&campaign.payment_status!=='paid'&&<p className="text-xs text-amber-800">Payment must be verified before approval.</p>}
    </article>)}</div>}
  </section>;
}
