import {useEffect,useState} from 'react';
import {useQuery,useMutation,useQueryClient} from '@tanstack/react-query';
import {openTILL} from '@/api/openTILLClient';
import {Button} from '@/components/ui/button';
import {Card,CardContent,CardDescription,CardHeader,CardTitle} from '@/components/ui/card';
import {Badge} from '@/components/ui/badge';
import {Cpu,ExternalLink,RefreshCw,CheckCircle,Lock,Puzzle} from 'lucide-react';
import OpenTILLPayChipSetup from '@/components/merchant/OpenTILLPayChipSetup';

const isExtension = chip => chip.activation_type === 'builder_extension';
export default function Motherboard(){
 const [user,setUser]=useState(null),queryClient=useQueryClient();
 useEffect(()=>{openTILL.auth.me().then(setUser).catch(()=>{});},[]);
 const access=useQuery({queryKey:['merchant-chip-access',user?.id],queryFn:()=>openTILL.chipPurchaseFeatures(),enabled:!!user,refetchInterval:30000});
 const catalog=useQuery({queryKey:['motherboard-catalog'],queryFn:()=>openTILL.publicCatalog('chips')});
 const allChips=catalog.data?.items||[],licenses=access.data?.items||[];
 const canManage=user?.role==='merchant_owner'&&!user?.is_impersonating&&!access.data?.demo;
 const canOpen=['merchant_owner','merchant_admin','merchant_manager'].includes(user?.role)&&!user?.is_impersonating&&!access.data?.demo;
 const toggle=useMutation({mutationFn:({id,enabled})=>openTILL.chipPurchaseAction(id,'install',{enabled}),onSuccess:()=>{queryClient.invalidateQueries({queryKey:['merchant-chip-access']});window.dispatchEvent(new Event('opentill:chip-access-changed'));}});
 const licenseFor=chipId=>licenses.find(i=>i.chip_id===chipId&&i.source==='included_core')||licenses.find(i=>i.chip_id===chipId&&i.activation_status==='active')||licenses.find(i=>i.chip_id===chipId&&!['superseded','expired'].includes(i.activation_status))||licenses.find(i=>i.chip_id===chipId);
 const core=allChips.filter(chip=>!isExtension(chip)&&chip.billing_type==='INCLUDED');
 const optional=allChips.filter(chip=>!isExtension(chip)&&chip.billing_type!=='INCLUDED');
 const builderChips=allChips.filter(isExtension);
 for(const license of licenses.filter(isExtension))if(!builderChips.some(chip=>chip.id===license.chip_id))builderChips.push({id:license.chip_id,name:license.name,image_url:license.image,activation_type:'builder_extension',listing_unavailable:true});
 const renderChip=chip=>{
  const license=licenseFor(chip.id),active=license?.activation_status==='active',manageable=license?.ownership_verified&&['active','disabled'].includes(license?.activation_status),extension=isExtension(chip);
  return <Card key={chip.id} className={active?'border-2 border-green-500':''}><CardHeader><div className="flex items-start justify-between gap-3"><img src={chip.image_url||(extension?'/chips/builder.svg':'/duc-token.png')} alt="" className="h-14 w-14 rounded-xl object-contain"/><Badge variant={active?'default':'outline'}>{active?<CheckCircle className="mr-1 h-3 w-3"/>:<Lock className="mr-1 h-3 w-3"/>}{license?String(license.activation_status||'unverified').replaceAll('_',' ') :access.data?.demo&&chip.billing_type==='INCLUDED'?'Demo access':access.isLoading?'Checking access':'Not activated'}</Badge></div><CardTitle>{chip.name}</CardTitle><CardDescription>{chip.short_description}</CardDescription>{chip.builder_id&&<a href={'/BuilderProfile?id='+encodeURIComponent(chip.builder_id)} className="text-sm font-semibold text-cyan-800 dark:text-cyan-300 underline">By {chip.builder_name||'this builder'}</a>}</CardHeader><CardContent className="space-y-3">
   {extension&&<p className="text-sm text-indigo-800 dark:text-indigo-200">{chip.runtime_available?(active?'Your merchant can open this app in its Chip workspace.':'Mint and activate this Chip to open its reviewed app in your merchant workspace.'):'App setup is still required from the builder. This license applies only to this extension.'}</p>}
   {license?.source==='included_core'&&<p className="text-sm text-emerald-800 dark:text-emerald-300">Included with the core system · $0. No NFT or renewal payment required.</p>}
   {license?.ends_at&&<p className="text-sm">Access ends {new Date(license.ends_at).toLocaleString()}</p>}
   <OpenTILLPayChipSetup chip={chip} active={active} canManage={canManage} compact/>
   {license?.activation_status==='not_owned'&&<p className="text-sm text-amber-800">Return the original Chip NFT to its receiving wallet to restore access. Transferring the NFT does not transfer its merchant license.</p>}
   {license?.activation_status==='ownership_unavailable'&&<p className="text-sm text-amber-800">Unable to verify NFT ownership right now. Refresh to check again.</p>}
   {license?.mint&&<a className="block break-all text-xs text-cyan-700 underline" target="_blank" rel="noreferrer" href={'https://explorer.solana.com/address/'+license.mint}>View Chip NFT</a>}
   {canOpen&&extension&&active&&chip.runtime_available&&<Button asChild className="w-full"><a href={'/ChipWorkspace?id='+encodeURIComponent(chip.id)}>Open Chip</a></Button>}
   {canManage&&manageable&&<Button className="w-full" variant={active?'outline':'default'} disabled={toggle.isPending} onClick={()=>toggle.mutate({id:license.id,enabled:!active})}>{extension?(active?'Disable extension':'Enable extension'):(active?'Disable feature':'Enable feature')}</Button>}
   {chip.listing_unavailable?<p className="text-sm text-slate-600 dark:text-slate-300">The Marketplace listing is currently unavailable. Your recorded license status is shown above.</p>:<Button asChild variant="outline" className="w-full"><a href={'/ChipDetail?id='+encodeURIComponent(chip.id)}>{chip.billing_type==='INCLUDED'?'View included Chip':license?'View Chip / renewal':extension?'Mint & activate':'Get this Chip'}</a></Button>}
  </CardContent></Card>;
 };
 return <div className="min-h-screen bg-gray-50 p-4 dark:bg-gray-900 sm:p-6"><div className="mx-auto max-w-7xl space-y-6">
  <div className="flex flex-wrap items-center justify-between gap-4"><div className="flex items-center gap-3"><div className="rounded-xl bg-cyan-700 p-3 text-white"><Cpu className="h-7 w-7"/></div><div><h1 className="text-3xl font-bold text-gray-900 dark:text-white">Motherboard</h1><p className="text-gray-600 dark:text-gray-300">Core features, builder extensions and wallet-held Chip licenses</p></div></div><div className="flex gap-2"><Button variant="outline" onClick={()=>Promise.all([access.refetch(),catalog.refetch()])} disabled={access.isFetching||catalog.isFetching}><RefreshCw className="mr-2 h-4 w-4"/>Refresh</Button><Button asChild><a href="/Marketplace"><ExternalLink className="mr-2 h-4 w-4"/>Marketplace</a></Button></div></div>
  <Card><CardHeader><CardTitle>Enabled core features</CardTitle><CardDescription>Included Chips are automatically available to active merchants without a purchase or NFT. Free and paid Chips activate after a verified wallet transaction; keep their NFT and renew recurring licenses before expiry. Payment providers still need their own setup and approval.</CardDescription></CardHeader><CardContent>
   {access.isLoading?<p>Checking Chip licenses…</p>:access.error?<p role="alert" className="text-red-700">{access.error.message}</p>:<div className="flex flex-wrap gap-2">{(access.data?.features||[]).map(flag=><Badge key={flag} className="bg-green-100 text-green-900">{flag.replaceAll('_',' ')}</Badge>)}</div>}
   {access.data?.demo&&<p className="mt-3 text-sm">All demo features are available. Demo access does not mint an NFT or enable live processing.</p>}
  </CardContent></Card>
  {toggle.error&&<p role="alert" className="rounded bg-red-50 p-3 text-red-800">{toggle.error.message}</p>}
  {catalog.error&&<p role="alert">Unable to load the Chip catalog. Try Refresh.</p>}
  <section aria-labelledby="core-chip-heading" className="space-y-4"><h2 id="core-chip-heading" className="text-xl font-bold text-slate-900 dark:text-white">Included with core · $0</h2><div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">{core.map(renderChip)}</div></section>
  {optional.length>0&&<section aria-labelledby="optional-chip-heading" className="space-y-4"><h2 id="optional-chip-heading" className="text-xl font-bold text-slate-900 dark:text-white">Optional Chips</h2><div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">{optional.map(renderChip)}</div></section>}
  <section id="builder-extensions" aria-labelledby="builder-extension-heading" className="scroll-mt-28 space-y-4 rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4 dark:border-indigo-900 dark:bg-indigo-950/20 sm:p-6"><div className="flex items-start gap-3"><Puzzle className="mt-1 h-6 w-6 shrink-0 text-indigo-700 dark:text-indigo-300"/><div><h2 id="builder-extension-heading" className="text-xl font-bold text-slate-900 dark:text-white">Builder extensions</h2><p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-300">Each builder Chip has its own merchant license and app. After minting and activation, use Open Chip for a reviewed app. Its saved data stays separate for each merchant and Chip; provider accounts or other setup described by the builder may still be needed.</p>{!access.error&&access.data&&<p className="mt-2 text-sm font-semibold text-indigo-800 dark:text-indigo-200">{(access.data.extensions||[]).length} currently enabled</p>}</div></div><div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">{builderChips.map(renderChip)}</div>{!builderChips.length&&!catalog.isLoading&&<p className="text-sm text-slate-600 dark:text-slate-300">No builder extension listings or licenses are available here yet.</p>}</section>
 </div></div>;
}
