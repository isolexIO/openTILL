import {priceSolanaPOS} from './solana-pay-policy.js';
import {priceOnlineBase} from './online-order-pricing.js';
import {quotePizza} from '../shared/pizza.js';

const fail=message=>Object.assign(new Error(message),{status:409});
const record=value=>value&&typeof value==='object'&&!Array.isArray(value);
function money(value,{signed=false}={}){
  const amount=Number(value);
  if(!['number','string'].includes(typeof value)||value===''||!Number.isFinite(amount)||(!signed&&amount<0)||Math.abs(amount)>999999.99||Math.abs(amount*100-Math.round(amount*100))>1e-5)throw fail('Invalid catalog or open-item price');
  return Math.round(amount*100);
}
function applies(group,product){
  return group.is_active!==false&&group.is_available!==false&&group.merchant_id===product.merchant_id&&(
    group.apply_to_all_products===true||Array.isArray(group.applies_to_product_ids)&&group.applies_to_product_ids.includes(product.id)||
    !!product.department_id&&Array.isArray(group.applies_to_department_ids)&&group.applies_to_department_ids.includes(product.department_id));
}
function groupLimits(group){
  const min=Number(group.min_required??0),max=Number(group.max_allowed??0);
  if(!['single','multi'].includes(group.selection_type)||!Number.isSafeInteger(min)||min<0||!Number.isSafeInteger(max)||max<0||min>100||max>100||max>0&&max<min||group.selection_type==='single'&&min>1||!Array.isArray(group.options))throw fail('Modifier group needs merchant configuration');
  return {min,max:group.selection_type==='single'?1:max||100};
}
function selectedModifiers(item,product,groups){
  if(item.modifiers!==undefined&&!Array.isArray(item.modifiers))throw fail('Invalid item modifiers');
  const selections=item.modifiers||[];
  if(selections.length>100||selections.some(value=>!record(value)))throw fail('Invalid item modifiers');
  const pizza=selections.filter(value=>value.type==='pizza');
  const canonical=[];
  if(product.pizza_config?.enabled===true){
    // Catalog configuration, not a client marker, determines whether pizza selection is mandatory.
    if(pizza.length!==1)throw fail('Configure this pizza before checkout');
    const quote=quotePizza(product,pizza[0].selection);
    if(pizza[0].configuration_version!==quote.modifier.configuration_version)throw fail('Pizza configuration changed. Rebuild this item');
    canonical.push(quote.modifier);
  }else if(pizza.length)throw fail('Pizza selection is not available for this product');
  const applicable=groups.filter(group=>record(group)&&applies(group,product));
  if(new Set(applicable.map(group=>group.id)).size!==applicable.length||applicable.some(group=>!group.id))throw fail('Ambiguous modifier group configuration');
  const limits=new Map(applicable.map(group=>[group.id,groupLimits(group)]));
  const candidates=[];
  if(product.modifiers!==undefined&&!Array.isArray(product.modifiers))throw fail('Product modifiers need merchant configuration');
  for(const [index,option] of (product.modifiers||[]).entries()){
    if(record(option)&&option.is_available!==false&&option.is_active!==false)candidates.push({key:'legacy:'+index,option,group:null});
  }
  for(const group of applicable){
    for(const [index,option] of group.options.entries()){
      if(record(option)&&option.is_available!==false&&option.is_active!==false)candidates.push({key:'group:'+group.id+':'+index,option,group});
    }
  }
  const used=new Set(),counts=new Map();
  for(const selection of selections.filter(value=>value.type!=='pizza')){
    // Selection and version fields cannot be smuggled through as ordinary modifiers.
    if(selection.selection!==undefined||selection.configuration_version!==undefined)throw fail('Invalid pizza modifier');
    const optionId=selection.option_id??selection.id;
    if(optionId===undefined&&(typeof selection.name!=='string'||!selection.name))throw fail('Choose a catalog modifier');
    const matches=candidates.filter(({option,group})=>{
      if(optionId!==undefined&&option.id!==optionId)return false;
      if(optionId===undefined&&option.name!==selection.name)return false;
      if(selection.name!==undefined&&selection.name!==option.name)return false;
      if(selection.group_id!==undefined&&(!group||selection.group_id!==group.id))return false;
      const groupName=selection.group_name??selection.group;
      if(groupName!==undefined&&groupName!==(group?.name??option.group??''))return false;
      if(selection.type!==undefined&&selection.type!==(option.type??'modifier'))return false;
      return true;
    });
    if(matches.length!==1)throw fail('Modifier is unavailable or ambiguous. Refresh the catalog');
    const {key,option,group}=matches[0];
    if(used.has(key))throw fail('Duplicate modifier selection');
    used.add(key);
    if(typeof option.name!=='string'||!option.name.trim()||option.name.length>160)throw fail('Invalid catalog modifier name');
    const modifier={name:option.name,price_adjustment:money(option.price_adjustment??0,{signed:true})/100};
    if(option.id!==undefined)modifier.id=option.id;
    if(option.type!==undefined)modifier.type=option.type;
    if(group){modifier.group_id=group.id;modifier.group=group.name;modifier.option_id=option.id;counts.set(group.id,(counts.get(group.id)||0)+1);}
    else if(option.group!==undefined)modifier.group=option.group;
    canonical.push(modifier);
  }
  for(const [id,limit] of limits){
    const count=counts.get(id)||0;
    if(count<limit.min||count>limit.max)throw fail('Choose the required number of options for each modifier group');
  }
  return canonical;
}
function canonicalLines(items,products,groups,{merchantId,allowOpenItems=false,online=false}={}){
  if(!Array.isArray(items)||!items.length||items.length>100)throw fail('Order must contain 1 to 100 items');
  if(!Array.isArray(products)||!Array.isArray(groups))throw fail('Catalog pricing is unavailable');
  return items.map((item,index)=>{
    if(!record(item)||typeof item.product_id!=='string'||!item.product_id||item.product_id.length>100)throw fail('Choose a catalog item');
    const matches=products.filter(product=>record(product)&&product.id===item.product_id);
    if(matches.length>1)throw fail('Ambiguous product configuration');
    let product=matches[0];
    if(product&&merchantId&&product.merchant_id!==merchantId)throw fail('Product belongs to another merchant');
    if(product?.is_active===false||product?.is_available===false)throw fail('Product is unavailable');
    const open=item.is_open_item===true||product?.is_open_item===true;
    let base,modifiers;
    if(open){
      if(online||allowOpenItems!==true||item.is_open_item!==true||product&&product.is_open_item!==true||!product&&!/^open-[A-Za-z0-9_-]+$/.test(item.product_id))throw fail('Open item requires authorized merchant-assisted pricing');
      if(item.modifiers!==undefined&&(!Array.isArray(item.modifiers)||item.modifiers.length))throw fail('Open items cannot have catalog modifiers');
      base=money(item.unit_price);
      if(base<=0)throw fail('Open item requires a positive price');
      const name=product?.name||item.product_name||'Open item';
      if(typeof name!=='string'||!name.trim()||name.length>160||/[\x00-\x1f]/.test(name))throw fail('Invalid open-item name');
      product=product||{id:item.product_id,name,merchant_id:merchantId};
      modifiers=[];
    }else{
      if(!product)throw fail('Product is not in this merchant catalog');
      base=money(product.price);
      modifiers=selectedModifiers(item,product,groups);
    }
    const unit=base+modifiers.reduce((sum,modifier)=>sum+money(modifier.price_adjustment,{signed:true}),0);
    if(unit<0||unit>99999999)throw fail('Invalid modified item price');
    // Temporary IDs keep two differently configured lines of one product separate in the existing pricing helpers.
    const internalId='paypal-line-'+index;
    return {item:{...item,product_id:internalId,is_open_item:false,modifiers:[]},product:{...product,id:internalId,price:unit/100,is_open_item:false},originalId:item.product_id,base:base/100,modifiers,open};
  });
}
function restore(quote,lines){
  return {...quote,items:quote.items.map((item,index)=>({...item,product_id:lines[index].originalId,unit_price:lines[index].base,modifiers:lines[index].modifiers,is_open_item:lines[index].open}))};
}
// Callers must load merchant-scoped products/groups and prove owner + station permission before allowOpenItems.
export function pricePayPalPOS(input,products,settings={},allowDiscount=false,{modifierGroups=[],allowOpenItems=false}={}){
  const lines=canonicalLines(input?.items,products,modifierGroups,{merchantId:input?.merchant_id,allowOpenItems});
  return restore(priceSolanaPOS({...input,items:lines.map(line=>line.item)},lines.map(line=>line.product),settings,allowDiscount),lines);
}
export function pricePayPalOnline(items,products,settings={},fulfillment,modifierGroups=[]){
  const lines=canonicalLines(items,products,modifierGroups,{merchantId:settings.merchant_id,online:true});
  return restore(priceOnlineBase(lines.map(line=>line.item),lines.map(line=>line.product),settings,fulfillment),lines);
}
