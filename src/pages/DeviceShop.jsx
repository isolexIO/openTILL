import {useState,useEffect} from 'react';
import {useQuery} from '@tanstack/react-query';
import {openTILL} from '@/api/openTILLClient';
import DUCPrice from '@/components/shared/DUCPrice';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Badge} from '@/components/ui/badge';
import {Card,CardContent,CardHeader,CardTitle,CardDescription} from '@/components/ui/card';
import {ShoppingCart,Search,Package,Star,ArrowUpRight,Monitor,SlidersHorizontal} from 'lucide-react';
import {useLanguage} from '@/lib/i18n/useLanguage';
import {isShopProduct,shopCategories,shopCategory} from '../../shared/device-shop';
import {signupReferral} from '@/lib/referralEntry';
import {terminalInquiryUrl,deviceMatchesFilters,devicePriceMode,devicePurchaseUrl,externalDeviceUrl,isAmazonDevice} from '../../shared/terminal-catalog';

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
 const [selectedCategory,setCategory]=useState(()=>shopCategory(new URLSearchParams(window.location.search).get('category')));
 const [searchTerm,setSearchTerm]=useState(()=>{
  const params=new URLSearchParams(window.location.search);
  return params.get('category')==='card_readers'||params.has('msp')?'':params.get('search')||'';
 });
 useEffect(()=>{
  if(!requestedFilters)return;
  setCategory(shopCategory(requestedFilters.category));
  setSearchTerm('');
 },[requestedFilters]);
 useEffect(()=>{
  if(embedded)return;
  const url=new URL(window.location.href);
  for(const [key,value] of [['category',selectedCategory],['msp',null],['search',searchTerm]]){
   if(!value||value==='all')url.searchParams.delete(key);else url.searchParams.set(key,value);
  }
  window.history.replaceState(window.history.state,'',url);
 },[embedded,selectedCategory,searchTerm]);
 const {data:products=[],isLoading,error,refetch}=useQuery({queryKey:['affiliateProducts'],queryFn:async()=>{const result=await openTILL.publicCatalog('devices');if(!Array.isArray(result.items))throw Error('Device catalog unavailable');return result.items.filter(isShopProduct);}});
 const categoryTranslations={terminals:'catTerminals',printers:'catPrinters',scanners:'catScanners',displays:'catDisplays',accessories:'catAccessories'};
 const categoryIcons={terminals:Monitor,scanners:Search,displays:Monitor,tablets:Monitor};
 const categories=[['all',t('deviceShop.catAll'),Package],...Object.entries(shopCategories).map(([id,label])=>[id,categoryTranslations[id]?t('deviceShop.'+categoryTranslations[id]):label,categoryIcons[id]||Package])];
 const filteredProducts=products.filter(p=>deviceMatchesFilters(p,{category:selectedCategory},searchTerm));
 const amazonProducts=products.filter(isAmazonDevice);
 return <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
  <section className="bg-slate-950 text-white"><div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8"><div className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-cyan-200"><Monitor className="h-4 w-4"/>POS hardware &amp; accessories</div><div className="flex flex-wrap items-end justify-between gap-6"><div className="max-w-3xl"><h1 className="text-3xl font-black sm:text-4xl">{t('deviceShop.title')}</h1><p className="mt-3 text-base leading-relaxed text-slate-300 sm:text-lg">Build your counter with POS workstations, scanners, printers, drawers, displays and accessories. For a card reader, check the options with your payment processor.</p></div><div className="rounded-2xl border border-white/10 bg-white/5 px-5 py-4"><strong className="block text-2xl text-white">{isLoading?'…':products.length}</strong><span className="text-xs text-slate-400">Hardware listings</span></div></div></div></section>
  <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
   {selectedCategory==='terminals'&&<p className="rounded-xl border border-slate-200 bg-white p-4 text-sm leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">POS terminals are workstations for running your checkout software. Check the operating system, browser support and peripheral requirements.</p>}
   {amazonProducts.length>0&&<p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"><strong>Amazon affiliate disclosure:</strong> As an Amazon Associate I earn from qualifying purchases. Amazon purchases are completed on Amazon; check the current price, exact model and seller there.</p>}
   <section aria-label="Device filters" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-slate-900"><div className="flex items-center gap-2 text-sm font-bold"><SlidersHorizontal className="h-4 w-4"/>Find your device</div><label className="relative block"><span className="sr-only">Search devices</span><Search className="absolute left-3 top-3 h-5 w-5 text-slate-400"/><Input placeholder="Search by model or hardware type…" value={searchTerm} onChange={e=>setSearchTerm(e.target.value)} className="pl-10"/></label>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by device category">{categories.map(([id,label,Icon])=><Button key={id} type="button" variant="outline" aria-pressed={selectedCategory===id} onClick={()=>setCategory(id)} className={selectedCategory===id?'!border-slate-900 !bg-slate-900 !text-white dark:!border-slate-100 dark:!bg-slate-100 dark:!text-slate-900':'!bg-white !text-slate-700 dark:!bg-slate-900 dark:!text-slate-200'}><Icon className="mr-2 h-4 w-4"/>{label}</Button>)}</div>
   </section>
   {error&&<div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-900">Unable to load devices. <button type="button" className="font-semibold underline" onClick={()=>refetch()}>Try again</button></div>}
   {isLoading?<p role="status" className="py-10 text-center">{t('deviceShop.loading')}</p>:<><div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500 dark:text-slate-400"><span>{filteredProducts.length} {filteredProducts.length===1?'device':'devices'} shown</span><span>Setup requirements and source links are shown on each listing</span></div><div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">{filteredProducts.map(product=>{
    const source=externalDeviceUrl(product.compatibility_source),life=externalDeviceUrl(product.lifecycle_source),amazon=isAmazonDevice(product),priceMode=devicePriceMode(product),buyUrl=devicePurchaseUrl(product);
    return <Card key={product.id} className="flex flex-col overflow-hidden rounded-2xl border-slate-200 shadow-sm transition-shadow hover:shadow-lg dark:border-slate-800 dark:bg-slate-900"><DeviceImage product={product}/><CardHeader className="space-y-3"><div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{priceMode==='quote'?'POS workstation':amazon?'Amazon hardware':'Retail hardware'}</Badge></div><CardTitle className="text-xl leading-snug">{product.name}</CardTitle><CardDescription className="leading-relaxed">{product.description}</CardDescription>{product.integration_path&&<p className="text-xs font-medium text-slate-500 dark:text-slate-400">Connection: {product.integration_path}</p>}</CardHeader><CardContent className="mt-auto space-y-4">
     {(product.integration_note||source)&&<details open className="rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800"><summary className="cursor-pointer font-semibold">Compatibility &amp; requirements</summary><p className="mt-2 leading-relaxed text-slate-600 dark:text-slate-300">{product.integration_note||'Confirm the exact model, connection and operating system before ordering.'}</p>{product.lifecycle_status==='verify_generation'&&<p className="mt-2 font-semibold text-amber-800 dark:text-amber-200">Confirm the exact hardware generation.</p>}<div className="mt-3 flex flex-wrap gap-3">{source&&<a href={source} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-indigo-700 underline dark:text-indigo-300">Product &amp; compatibility source<ArrowUpRight className="h-3 w-3"/></a>}{life&&<a href={life} target="_blank" rel="noopener noreferrer" className="font-medium text-indigo-700 underline dark:text-indigo-300">Support lifecycle ↗</a>}</div></details>}
     <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xl font-bold text-slate-900 dark:text-white">{priceMode==='quote'?'Price by quote':priceMode==='external'?(amazon?'Check price on Amazon':'Check seller price'):priceMode==='usd'?<DUCPrice usd={product.price}/>: 'Price not listed'}</span><span className="text-xs text-slate-500 dark:text-slate-400">{priceMode==='quote'?'Confirm configuration':t('deviceShop.affiliateBadge')}</span></div>{priceMode==='quote'?<Button asChild className="min-h-11 w-full bg-indigo-700 text-white hover:bg-indigo-800"><a href={terminalInquiryUrl(product,signupReferral())}>Request a quote</a></Button>:buyUrl?<Button asChild className="h-auto min-h-10 w-full whitespace-normal py-2.5 text-center !bg-indigo-700 !text-white hover:!bg-indigo-800"><a href={buyUrl} target="_blank" rel="sponsored noopener noreferrer"><ShoppingCart className="mr-2 h-4 w-4"/>{amazon?'View on Amazon':t('deviceShop.shop')}<ArrowUpRight className="ml-2 h-4 w-4"/></a></Button>:<Button disabled className="w-full">Product link unavailable</Button>}
    </CardContent></Card>;
   })}</div>{!filteredProducts.length&&!error&&<div className="py-12 text-center"><Package className="mx-auto mb-3 h-12 w-12 text-slate-400"/><p>{t('deviceShop.noProducts')}</p><button type="button" className="mt-3 font-semibold text-indigo-700 underline dark:text-indigo-300" onClick={()=>{setCategory('all');setSearchTerm('');}}>Clear filters</button></div>}</>}
   <p className="pb-8 text-xs leading-relaxed text-slate-500 dark:text-slate-400">Amazon listings link to the current seller price; no Amazon price or stock is cached here. DUC amounts shown for other priced retail listings are live USD equivalents. External sellers set final prices and payment methods.</p>
  </div>
 </div>;
}
