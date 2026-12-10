import {useState} from 'react';
import {formatMoney} from '../../../shared/currency.js';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import PizzaBuilder from '@/components/pizzeria/PizzaBuilder';

export function onlineProductGroups(product, groups = []) {
  const active = option => option?.is_active !== false && option?.is_available !== false;
  const result = groups.filter(group => active(group) && group.merchant_id === product.merchant_id && (
    group.apply_to_all_products === true || group.applies_to_product_ids?.includes(product.id) ||
    product.department_id && group.applies_to_department_ids?.includes(product.department_id)
  )).map(group => ({...group, options:(group.options || []).filter(active)}));
  const legacy = (product.modifiers || []).filter(active);
  if (legacy.length) result.unshift({id:'legacy', name:'Additional options', min_required:0, max_allowed:0, selection_type:'multi', legacy:true, options:legacy});
  return result.map(group => ({...group,selectionGroupKey:group.legacy?'legacy':'group:'+group.id,options:group.options.map((option,index)=>({...option,selectionKey:(group.legacy?'legacy':'group:'+group.id)+':'+index}))}));
}

export function onlineSelectedModifiers(groups, selected) {
  return groups.flatMap(group => {
    const options = group.options.filter(option => selected.includes(option.selectionKey));
    const min = Number(group.min_required ?? 0), configuredMax = Number(group.max_allowed ?? 0), max = group.selection_type === 'single' ? 1 : configuredMax || 100;
    if (!['single','multi'].includes(group.selection_type) || !Number.isInteger(min) || min < 0 || min > 100 || !Number.isInteger(configuredMax) || configuredMax < 0 || configuredMax > 100 || max < min) throw new Error('This item’s options need merchant configuration.');
    if (options.length < min || options.length > max) throw new Error(`Choose ${min === max ? min : min+'–'+max} options for ${group.name}.`);
    return options.map(option => ({
      ...(option.id !== undefined ? {id:option.id} : {}), name:option.name, price_adjustment:Number(option.price_adjustment ?? 0),
      ...(option.type !== undefined ? {type:option.type} : {}),
      ...(!group.legacy ? {group_id:group.id,group:group.name,...(option.id !== undefined ? {option_id:option.id} : {})} : option.group !== undefined ? {group:option.group} : {})
    }));
  });
}

export default function OnlineMenuOptions({product,groups,onAddToCart,onCancel,currency='USD'}) {
  const choices = onlineProductGroups(product,groups);
  const [selected,setSelected] = useState(()=>choices.flatMap(group=>group.options.filter(option=>option.is_default===true).map(option=>option.selectionKey)));
  const [pizza,setPizza] = useState(null),[error,setError] = useState('');
  const [phase,setPhase] = useState(product.pizza_config?.enabled===true?'pizza':'options');
  function toggle(group,option) {
    setSelected(current=>current.includes(option.selectionKey)?current.filter(key=>key!==option.selectionKey):[
      ...(group.selection_type==='single'?current.filter(key=>!group.options.some(item=>item.selectionKey===key)):current),option.selectionKey
    ]);setError('');
  }
  function add() {
    try {const modifiers=onlineSelectedModifiers(choices,selected);onAddToCart(product,[...(pizza?[pizza]:[]),...modifiers]);}
    catch(failure){setError(failure.message);}
  }
  const adjustment=choices.flatMap(group=>group.options).filter(option=>selected.includes(option.selectionKey)).reduce((sum,option)=>sum+Math.round(Number(option.price_adjustment??0)*100),0);
  const price=(Math.round(Number(product.price)*100)+Math.round(Number(pizza?.price_adjustment??0)*100)+adjustment)/100;
  return <Dialog open onOpenChange={open=>{if(!open)onCancel();}}><DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Customize {product.name}</DialogTitle><DialogDescription>Select your options. Prices are checked against the merchant’s catalog at checkout.</DialogDescription></DialogHeader>
    {phase==='pizza'?<PizzaBuilder product={product} currency={currency} onCancel={onCancel} confirmLabel={choices.length?'Continue to options':'Add pizza to cart'} onConfirm={(_selection,quote)=>{if(choices.length){setPizza(quote.modifier);setPhase('options');}else onAddToCart(product,[quote.modifier]);}}/>:<div className="space-y-5">
      {pizza&&<div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950"><p>{pizza.name}</p><Button type="button" variant="link" onClick={()=>setPhase('pizza')}>Edit pizza</Button></div>}
      {choices.map(group=><fieldset key={group.selectionGroupKey} className="rounded-xl border p-4"><legend className="px-2 font-semibold">{group.name}</legend><p className="mb-3 text-sm text-muted-foreground">{Number(group.min_required)>0?'Required · minimum '+group.min_required:'Optional'}{group.selection_type==='single'?' · choose one':Number(group.max_allowed)>0?' · maximum '+group.max_allowed:''}</p><div className="space-y-2">{group.options.map(option=><label key={option.selectionKey} className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border p-3"><span className="flex items-center gap-3"><input type="checkbox" checked={selected.includes(option.selectionKey)} onChange={()=>toggle(group,option)}/>{option.name}</span><span className="whitespace-nowrap text-sm">{Number(option.price_adjustment??0)<0?'−':'+'}{formatMoney(Math.abs(Number(option.price_adjustment??0)),currency)}</span></label>)}</div></fieldset>)}
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}<div className="flex flex-wrap items-center justify-between gap-3"><strong className="text-xl">{formatMoney(price,currency,{showCode:true})}</strong><div className="flex gap-3"><Button type="button" variant="outline" onClick={onCancel}>Cancel</Button><Button type="button" onClick={add} disabled={!Number.isFinite(price)||price<0}>Add to cart</Button></div></div>
    </div>}
  </DialogContent></Dialog>;
}
