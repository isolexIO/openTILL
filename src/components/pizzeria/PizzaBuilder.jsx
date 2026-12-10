import {useState,useMemo} from 'react';
import {Button} from '@/components/ui/button';
import {quotePizza,defaultPizzaSelection} from '../../../shared/pizza.js';
import {formatMoney} from '../../../shared/currency.js';
const cells={pepperoni:[0,0],mushroom:[1,0],olive:[2,0],pepper:[0,1],onion:[1,1],cheese:[2,1],herb:[0,2]};
function Ingredient({appearance,className=''}){
 const [col,row]=cells[appearance]||cells.herb;
 return <span aria-hidden="true" className={'inline-block shrink-0 '+className} style={{backgroundImage:'url(/pizza/toppings-atlas-v1.png)',backgroundSize:'300% 300%',backgroundPosition:`${col*50}% ${row*50}%`}}/>;
}
export function PizzaGraphic({config,selection}){
 return <figure className="mx-auto max-w-[440px]">
 <div className="relative aspect-square rounded-full bg-amber-50 dark:bg-slate-800" role="img" aria-label="Photo-style pizza preview showing selected whole, left or right half toppings">
 <img src={selection.cheese==='none'?'/pizza/tomato-pizza-v1.png':'/pizza/cheese-pizza-v1.png'} alt="" className="absolute inset-0 w-full h-full object-contain" fetchPriority="high"/>
 {selection.toppings.flatMap(t=>{const option=config.toppings.find(o=>o.id===t.id),n=(t.side==='whole'?14:7)*t.portion,seed=config.toppings.indexOf(option)*.91;return Array.from({length:n},(_,i)=>{const angle=t.side==='whole'?i*2.399963+seed:t.side==='left'?Math.PI/2+((i*.618034+seed)%1)*Math.PI:-Math.PI/2+((i*.618034+seed)%1)*Math.PI;const radius=8+Math.sqrt((i+.5)/n)*25;return <span key={t.id+i} className="absolute w-[14%] h-[14%] pointer-events-none" style={{left:`${50+Math.cos(angle)*radius}%`,top:`${50+Math.sin(angle)*radius}%`,transform:`translate(-50%,-50%) rotate(${i*47}deg)`}}><Ingredient appearance={option.appearance} className="w-full h-full"/></span>;});})}
 </div><figcaption className="flex justify-between px-12 pt-2 text-xs font-semibold tracking-widest text-slate-600 dark:text-slate-300"><span>LEFT HALF</span><span>RIGHT HALF</span></figcaption>
 <p className="text-center text-xs text-slate-500 mt-2">Illustrative preview · your selected options appear in the order details.</p>
 </figure>;
}
export default function PizzaBuilder({product,onConfirm,onCancel,confirmLabel='Add pizza to cart',currency='USD'}){
 const money=c=>formatMoney(c/100,currency);
 const c=product.pizza_config;const [selection,setSelection]=useState(()=>defaultPizzaSelection(c)),[side,setSide]=useState('whole'),[portion,setPortion]=useState(1),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const quote=useMemo(()=>quotePizza(product,selection),[product,selection]);
 const option=(key,value)=>setSelection(s=>({...s,[key]:value}));
 function topping(id){setSelection(s=>({...s,toppings:[...s.toppings.filter(t=>t.id!==id),{id,side,portion}].sort((a,b)=>a.id.localeCompare(b.id))}));}
 async function confirm(){if(busy)return;setBusy(true);setError('');try{await onConfirm(selection,quote);}catch(e){setError(e.response?.data?.error||e.message||'Pizza could not be added');}finally{setBusy(false);}}
 return <section className="space-y-4 text-slate-900 dark:text-slate-100" aria-label="Graphical pizza builder">
  <div className="flex justify-between gap-3"><div><h2 className="text-2xl font-bold">Build {product.name}</h2><p className="text-sm text-slate-600 dark:text-slate-300">Size, crust, sauce, cheese and toppings by half.</p></div><strong aria-live="polite" className="text-xl">{money(quote.total_cents)}</strong></div>
  <div className="grid md:grid-cols-2 gap-5"><div><PizzaGraphic config={c} selection={selection}/><div className="grid grid-cols-3 gap-2 my-3" role="group" aria-label="Topping placement">{['whole','left','right'].map(v=><Button key={v} variant={side===v?'default':'outline'} aria-pressed={side===v} disabled={busy} onClick={()=>setSide(v)}>{v==='whole'?'Whole':v==='left'?'Left half':'Right half'}</Button>)}</div><div className="flex gap-2" role="group" aria-label="Topping portion">{[[1,'Normal'],[2,'Extra ×2']].map(([v,label])=><Button key={v} variant={portion===v?'default':'outline'} aria-pressed={portion===v} disabled={busy} onClick={()=>setPortion(v)}>{label}</Button>)}</div><p className="text-xs my-2 text-slate-600 dark:text-slate-300">Placement and portion apply to the next topping you choose. Extra charges twice its configured price.</p></div>
   <div className="space-y-3">{[['size','sizes'],['crust','crusts'],['sauce','sauces'],['cheese','cheeses']].map(([key,group])=><label key={key} className="block text-sm capitalize">{key}<select aria-label={'Pizza '+key} disabled={busy} value={selection[key]} onChange={e=>option(key,e.target.value)} className="block w-full mt-1 border rounded-lg p-2 bg-white text-slate-900">{c[group].map(o=><option key={o.id} value={o.id}>{o.name}{o.price_cents?' +'+money(o.price_cents):''}</option>)}</select></label>)}
   <h3 className="font-semibold">Toppings</h3><div className="flex flex-wrap gap-2">{c.toppings.map(t=><Button key={t.id} disabled={busy} variant={selection.toppings.some(x=>x.id===t.id)?'default':'outline'} onClick={()=>topping(t.id)} className="h-auto min-h-14 gap-2 px-3 py-2"><Ingredient appearance={t.appearance} className="w-10 h-10"/><span>{t.name} +{money((side==='whole'?t.whole_cents:t.half_cents)*portion)}</span></Button>)}</div>
   <ul className="text-sm space-y-2">{selection.toppings.map(t=><li key={t.id} className="flex justify-between gap-2"><span>{c.toppings.find(x=>x.id===t.id)?.name} · {t.side}{t.portion===2?' · extra':''}</span><button type="button" disabled={busy} className="underline text-red-700 dark:text-red-300" onClick={()=>setSelection(s=>({...s,toppings:s.toppings.filter(x=>x.id!==t.id)}))}>Remove</button></li>)}</ul>
   </div></div>
  <p className="text-sm text-slate-600 dark:text-slate-300">{quote.modifier.name}</p>{error&&<p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
  <div className="flex gap-3 justify-end"><Button variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button><Button onClick={confirm} disabled={busy}>{busy?'Checking price…':confirmLabel+' · '+money(quote.total_cents)}</Button></div>
 </section>;
}
