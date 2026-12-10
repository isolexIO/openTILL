const fail=message=>Object.assign(new Error(message),{status:400});
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,40}$/.test(v);
const money=v=>Number.isSafeInteger(v)&&v>=0&&v<=100000;
const name=v=>typeof v==='string'&&v.trim().length>0&&v.length<=80&&!/[\x00-\x1f]/.test(v);
export function validatePizzaConfig(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw fail('Pizza configuration required');
 const c={enabled:raw.enabled===true,version:Number.isSafeInteger(raw.version)&&raw.version>0?raw.version:1};
 for(const group of ['sizes','crusts','sauces','cheeses','toppings']){
  const rows=raw[group];if(!Array.isArray(rows)||rows.length>(group==='toppings'?40:12)||(group!=='toppings'&&!rows.length))throw fail('Configure valid pizza '+group);
  if(new Set(rows.map(r=>r?.id)).size!==rows.length)throw fail('Pizza option IDs must be unique within each group');
  c[group]=rows.map(r=>{
   if(!r||!id(r.id)||!name(r.name))throw fail('Pizza option needs a valid ID and name');
   if(group==='toppings'){
    if(!money(r.whole_cents)||!money(r.half_cents)||!['pepperoni','olive','pepper','onion','mushroom','cheese','herb'].includes(r.appearance||'herb'))throw fail('Invalid topping prices or appearance');
    return {id:r.id,name:r.name.trim(),whole_cents:r.whole_cents,half_cents:r.half_cents,appearance:r.appearance||'herb'};
   }
   if(!money(r.price_cents))throw fail('Pizza option prices must be nonnegative cents');return {id:r.id,name:r.name.trim(),price_cents:r.price_cents};
  });
 }
 return c;
}
export function quotePizza(product,selection){
 const c=validatePizzaConfig(product?.pizza_config);if(!c.enabled)throw fail('Pizza builder is not enabled for this product');
 const base=Number(product.price)*100;if(!Number.isFinite(base)||base<0||base>100000000||Math.abs(base-Math.round(base))>1e-5)throw fail('Invalid pizza catalog price');
 if(!selection||typeof selection!=='object'||Array.isArray(selection)||Object.keys(selection).some(k=>!['size','crust','sauce','cheese','toppings'].includes(k)))throw fail('Invalid pizza selection');
 let total=Math.round(base);const chosen={},labels=[];
 for(const [key,group] of [['size','sizes'],['crust','crusts'],['sauce','sauces'],['cheese','cheeses']]){const o=c[group].find(r=>r.id===selection[key]);if(!o)throw fail('Choose an available pizza '+key);chosen[key]=o.id;labels.push(o.name);total+=o.price_cents;}
 if(!Array.isArray(selection.toppings)||selection.toppings.length>40||new Set(selection.toppings.map(t=>t?.id)).size!==selection.toppings.length)throw fail('Invalid or duplicate toppings');
 chosen.toppings=selection.toppings.map(t=>{const o=c.toppings.find(r=>r.id===t?.id);if(!o||!['whole','left','right'].includes(t.side)||![1,2].includes(t.portion))throw fail('Choose available toppings, placement and portion');total+=(t.side==='whole'?o.whole_cents:o.half_cents)*t.portion;labels.push(o.name+' ('+t.side+(t.portion===2?', extra':'')+')');return {id:o.id,side:t.side,portion:t.portion};}).sort((a,b)=>a.id.localeCompare(b.id));
 if(!Number.isSafeInteger(total)||total>100000000)throw fail('Pizza price exceeds the supported limit');
 const modifier={type:'pizza',name:labels.join(' / '),price_adjustment:(total-Math.round(base))/100,selection:chosen,configuration_version:c.version};
 return {base_price:Math.round(base)/100,unit_price:total/100,total_cents:total,selection:chosen,modifier};
}
export function defaultPizzaSelection(config){const c=validatePizzaConfig(config);return {size:c.sizes[0].id,crust:c.crusts[0].id,sauce:c.sauces[0].id,cheese:c.cheeses[0].id,toppings:[]};}
// Editable example only; no product is created or repriced automatically.
export const examplePizzaConfig={enabled:true,version:1,sizes:[{id:'medium',name:'Medium',price_cents:0},{id:'large',name:'Large',price_cents:400}],crusts:[{id:'classic',name:'Classic crust',price_cents:0},{id:'thin',name:'Thin crust',price_cents:0}],sauces:[{id:'tomato',name:'Tomato sauce',price_cents:0},{id:'white',name:'White sauce',price_cents:100}],cheeses:[{id:'regular',name:'Regular cheese',price_cents:0},{id:'extra',name:'Extra cheese',price_cents:150},{id:'none',name:'No cheese',price_cents:0}],toppings:[{id:'pepperoni',name:'Pepperoni',whole_cents:200,half_cents:100,appearance:'pepperoni'},{id:'mushroom',name:'Mushrooms',whole_cents:150,half_cents:75,appearance:'mushroom'},{id:'olive',name:'Olives',whole_cents:150,half_cents:75,appearance:'olive'},{id:'pepper',name:'Green peppers',whole_cents:150,half_cents:75,appearance:'pepper'},{id:'onion',name:'Onions',whole_cents:150,half_cents:75,appearance:'onion'}]};
