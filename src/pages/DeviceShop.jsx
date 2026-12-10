import {useState,useEffect} from 'react';
import {useQuery} from '@tanstack/react-query';
import {openTILL} from '@/api/openTILLClient';
import DUCPrice from '@/components/shared/DUCPrice';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Badge} from '@/components/ui/badge';
import {Card,CardContent,CardHeader,CardTitle,CardDescription} from '@/components/ui/card';
import {ShoppingCart,Search,CreditCard,Package,Star,ArrowUpRight,Monitor,SlidersHorizontal} from 'lucide-react';
import {useLanguage} from '@/lib/i18n/useLanguage';
import {signupReferral} from '@/lib/referralEntry';
import {DEVICE_CATEGORIES,TERMINAL_MSPS,deviceMatchesFilters,devicePriceMode,devicePurchaseUrl,externalDeviceUrl,isAmazonDevice,normalizeDeviceShopFilters,terminalInquiryUrl,terminalStatusLabel} from '../../shared/terminal-catalog';

const mspColor={north:'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200',shift4:'bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200',cardpointe:'bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200',stripe:'bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200'};
function DeviceImage({product}){
 const [failedImages,setFailedImages]=useState([]);
 useEffect(()=>setFailedImages([]),[product.image_url,product.image_fallback_url]);
 const imageUrl=[product.image_url,product.image_fallback_url].find(url=>url&&!failedImages.includes(url));
 const showNote=imageUrl&&product.image_note&&(isAmazonDevice(product)||imageUrl===product.image_fallback_url);
 return <div className="relative flex aspect-[16/10] items-center justify-center overflow-hidden border-b border-slate-100 bg-white dark:border-slate-800">
   {imageUrl?<img src={imageUrl} alt={product.name+(showNote?' — '+product.image_note:'')} loading="lazy" decoding="async" onError={()=>setFailedImages(previous=>[...previous,imageUrl])} style={imageUrl===product.image_fallback_url&&product.image_scale?{transform:`scale(${Math.min(2,Math.max(1,Number(product.image_scale)||1))})`}:undefined} className={'h-full w-full object-contain p-5'+(showNote?' pb-12':'')}/>:<span className="px-5 text-center text-sm text-slate-500">Product photo unavailable</span>}
   {showNote&&<span className="absolute bottom-0 left-0 right-0 bg-white/95 px-3 py-2 text-center text-xs leading-snug text-slate-600">{product.image_note}</span>}
   {product.is_featured&&<Badge className="absolute right-3 top-3 border-0 bg-amber-400 text-amber-950"><Star className="mr-1 h-3 w-3"/>Featured</Badge>}
 </div>;
}
export default function DeviceShopPage({embedded=false,requestedFilters}={}){
 const {t}=useLanguage();
 const [filters,setFilters]=useState(()=>{
  const params=new URLSearchParams(window.location.search);
  return normalizeDeviceShopFilters({category:params.get('category'),msp:params.get('msp')},{fromMspLink:true});
 });
 const {category:selectedCategory,msp:selectedMsp}=filters;
 const [searchTerm,setSearchTerm]=useState(()=>new URLSearchParams(window.location.search).get('search')||'');
 useEffect(()=>{
  if(!requestedFilters)return;
  setFilters(normalizeDeviceShopFilters(requestedFilters,{fromMspLink:true}));
  setSearchTerm('');
 },[requestedFilters]);
 useEffect(()=>{
  if(embedded)return;
  const url=new URL(window.location.href);
  for(const [key,value] of [['category',selectedCategory],['msp',selectedMsp],['search',searchTerm]]){
   if(!value||value==='all')url.searchParams.delete(key);else url.searchParams.set(key,value);
  }
  window.history.replaceState(window.history.state,'',url);
 },[embedded,selectedCategory,selectedMsp,searchTerm]);
 const {data:products=[],isLoading,error,refetch}=useQuery({queryKey:['affiliateProducts'],queryFn:async()=>{const result=await openTILL.publicCatalog('devices');if(!Array.isArray(result.items))throw Error('Device catalog unavailable');return result.items.filter(p=>p.is_active);}});
 function changeCategory(category){setFilters(current=>normalizeDeviceShopFilters({category,msp:current.msp}));}
 function changeMsp(msp){setFilters(normalizeDeviceShopFilters({category:'card_readers',msp}));}
 const categoryTranslations={terminals:'catTerminals',card_readers:'catReaders',printers:'catPrinters',scanners:'catScanners',displays:'catDisplays',accessories:'catAccessories'};
 const categoryIcons={terminals:Monitor,card_readers:CreditCard,scanners:Search,displays:Monitor,tablets:Monitor};
 const categories=[['all',t('deviceShop.catAll'),Package],...Object.entries(DEVICE_CATEGORIES).map(([id,label])=>[id,categoryTranslations[id]?t('deviceShop.'+categoryTranslations[id]):label,categoryIcons[id]||Package])];
 const filteredProducts=products.filter(p=>deviceMatchesFilters(p,filters,searchTerm));
 const mspProducts=products.filter(p=>p.category==='card_readers'&&TERMINAL_MSPS[p.provider]);
 const amazonProducts=products.filter(isAmazonDevice);
 return <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
  <section className="bg-slate-950 text-white"><div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8"><div className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-cyan-200"><CreditCard className="h-4 w-4"/>POS hardware &amp; accessories</div><div className="flex flex-wrap items-end justify-between gap-6"><div className="max-w-3xl"><h1 className="text-3xl font-black sm:text-4xl">{t('deviceShop.title')}</h1><p className="mt-3 text-base leading-relaxed text-slate-300 sm:text-lg">Build your counter with POS workstations, scanners, printers, drawers, displays and accessories. Find payment devices under Card Readers, with MSP options and setup requirements on each listing.</p></div><div className="rounded-2xl border border-white/10 bg-white/5 px-5 py-4"><strong className="block text-2xl text-white">{isLoading?'…':products.length}</strong><span className="text-xs text-slate-400">Hardware listings · {mspProducts.length} MSP card readers</span></div></div></div></section>
  <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
   {selectedCategory==='card_readers'&&<div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4 text-sm leading-relaxed text-indigo-950 dark:border-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-100"><strong>Choose by MSP and integration, not by model name alone.</strong> Provider hardware support does not activate an openTILL connector. Confirm the exact device, firmware, merchant account and approval before ordering. Shift4 and CardPointe automatic dispatch is pending; North Cloud Ingenico still requires model and merchant approval. openTILL PAY supports the listed internet-connected Stripe readers for eligible merchants in the US and other Stripe-supported countries after account and reader setup.</div>}
   {selectedCategory==='terminals'&&<p className="rounded-xl border border-slate-200 bg-white p-4 text-sm leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">POS terminals are workstations for running your checkout software. Check the operating system, browser support and peripheral requirements. Find card payment devices and their MSP options under Card Readers.</p>}
   {amazonProducts.length>0&&<p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"><strong>Amazon affiliate disclosure:</strong> As an Amazon Associate I earn from qualifying purchases. Amazon purchases are completed on Amazon; check the current price, exact model and seller there.</p>}
   <section aria-label="Device filters" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900"><div className="flex items-center gap-2 text-sm font-bold"><SlidersHorizontal className="h-4 w-4"/>Find your device</div><label className="relative block"><span className="sr-only">Search devices and integrations</span><Search className="absolute left-3 top-3 h-5 w-5 text-slate-400"/><Input placeholder="Search model, MSP or integration…" value={searchTerm} onChange={e=>setSearchTerm(e.target.value)} className="pl-10"/></label>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by device category">{categories.map(([id,label,Icon])=><Button key={id} type="button" variant="outline" aria-pressed={selectedCategory===id} onClick={()=>changeCategory(id)} className={selectedCategory===id?'!border-slate-900 !bg-slate-900 !text-white dark:!border-slate-100 dark:!bg-slate-100 dark:!text-slate-900':'!bg-white !text-slate-700 dark:!bg-slate-900 dark:!text-slate-200'}><Icon className="mr-2 h-4 w-4"/>{label}</Button>)}</div>
    {selectedCategory==='card_readers'&&<div><p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Merchant services provider (MSP)</p><div className="flex flex-wrap gap-2" role="group" aria-label="Filter by MSP">{[['all','All MSPs'],...Object.entries(TERMINAL_MSPS)].map(([id,label])=><button type="button" key={id} aria-pressed={selectedMsp===id} onClick={()=>changeMsp(id)} className={'rounded-full border px-4 py-2 text-sm font-semibold transition-colors '+(selectedMsp===id?'border-indigo-700 bg-indigo-700 text-white':'border-slate-300 bg-white text-slate-800 hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200')}>{label}{id!=='all'&&<span className="ml-2 opacity-70">{mspProducts.filter(p=>p.provider===id).length}</span>}</button>)}</div></div>}
   </section>
   {error&&<div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">Unable to load devices. <button type="button" className="font-semibold underline" onClick={()=>refetch()}>Try again</button></div>}
   {isLoading?<p role="status" className="py-10 text-center">{t('deviceShop.loading')}</p>:<><div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500 dark:text-slate-400"><span>{filteredProducts.length} devices shown</span><span>Setup requirements and source links are shown on each listing</span></div><div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">{filteredProducts.map(product=>{
    const msp=TERMINAL_MSPS[product.provider],source=externalDeviceUrl(product.compatibility_source),life=externalDeviceUrl(product.lifecycle_source),amazon=isAmazonDevice(product),priceMode=devicePriceMode(product),buyUrl=devicePurchaseUrl(product);
    return <Card key={product.id} className="flex flex-col overflow-hidden rounded-2xl border-slate-200 shadow-sm transition-shadow hover:shadow-lg dark:border-slate-800 dark:bg-slate-900"><DeviceImage product={product}/><CardHeader className="space-y-3"><div className="flex flex-wrap items-center gap-2">{msp?<Badge className={'border-0 '+mspColor[product.provider]}>MSP: {msp}</Badge>:<Badge variant="outline">{amazon?'Amazon hardware':'Retail hardware'}</Badge>}{msp&&<Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">{terminalStatusLabel(product)}</Badge>}</div><CardTitle className="text-xl leading-snug">{product.name}</CardTitle><CardDescription className="leading-relaxed">{product.description}</CardDescription>{(msp||product.integration_path)&&<p className="text-xs font-medium text-slate-500 dark:text-slate-400">{msp?'Integration':'Connection'}: {product.integration_path||'Confirm with MSP'}</p>}</CardHeader><CardContent className="mt-auto space-y-4">
     {(msp||product.integration_note||source)&&<details open={!msp||product.category==='terminals'} className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800"><summary className="cursor-pointer font-semibold">Compatibility &amp; requirements</summary><p className="mt-2 leading-relaxed text-slate-600 dark:text-slate-300">{product.integration_note||(msp?'Confirm the exact model and approved openTILL connection with this MSP before ordering.':'Confirm the exact model, connection and operating system before ordering.')}</p>{product.lifecycle_status==='verify_generation'&&<p className="mt-2 font-semibold text-amber-800 dark:text-amber-200">Confirm the exact hardware generation.</p>}<div className="mt-3 flex flex-wrap gap-3">{source&&<a href={source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-indigo-700 underline dark:text-indigo-300">{msp?'MSP hardware source':'Product & compatibility source'}<ArrowUpRight className="h-3 w-3"/></a>}{life&&<a href={life} target="_blank" rel="noopener noreferrer" className="font-medium text-indigo-700 underline dark:text-indigo-300">Support lifecycle ↗</a>}</div></details>}
     <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xl font-bold text-slate-900 dark:text-white">{priceMode==='quote'?'Price by quote':priceMode==='external'?(amazon?'Check price on Amazon':'Check seller price'):priceMode==='usd'?<DUCPrice usd={product.price}/>: 'Price not listed'}</span><span className="text-xs text-slate-500 dark:text-slate-400">{msp?'MSP provisioning required':t('deviceShop.affiliateBadge')}</span></div>{msp?<Button asChild className="h-auto min-h-10 w-full whitespace-normal py-2.5 text-center !bg-indigo-700 !text-white hover:!bg-indigo-800"><a href={terminalInquiryUrl(product,signupReferral())}><ShoppingCart className="mr-2 h-4 w-4"/>{product.request_label||'Request compatibility review'}</a></Button>:buyUrl?<Button asChild className="h-auto min-h-10 w-full whitespace-normal py-2.5 text-center !bg-indigo-700 !text-white hover:!bg-indigo-800"><a href={buyUrl} target="_blank" rel="sponsored noopener noreferrer"><ShoppingCart className="mr-2 h-4 w-4"/>{amazon?'View on Amazon':t('deviceShop.shop')}<ArrowUpRight className="ml-2 h-4 w-4"/></a></Button>:<Button disabled className="w-full">Product link unavailable</Button>}
    </CardContent></Card>;
   })}</div>{!filteredProducts.length&&!error&&<div className="py-12 text-center"><Package className="mx-auto mb-3 h-12 w-12 text-slate-400"/><p>{t('deviceShop.noProducts')}</p><button type="button" className="mt-3 font-semibold text-indigo-700 underline dark:text-indigo-300" onClick={()=>{setFilters(normalizeDeviceShopFilters());setSearchTerm('');}}>Clear filters</button></div>}</>}
   <p className="pb-8 text-xs leading-relaxed text-slate-500 dark:text-slate-400">Amazon listings link to the current seller price; no Amazon price or stock is cached here. DUC amounts shown for other priced retail listings are live USD equivalents. External sellers set final prices and payment methods. MSP devices need a current quote and approval; this catalog does not indicate stock or a live payment connection. Older end-of-service models are not offered as new CardPointe recommendations.</p>
  </div>
 </div>;
}
