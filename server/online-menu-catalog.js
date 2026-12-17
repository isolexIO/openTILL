import pool from './db.js';
import {get,parse,fail} from './workflow-store.js';
import {isDemoSession} from './demo-session.js';
import {validatePizzaConfig} from '../shared/pizza.js';
import {merchantCurrency} from '../shared/currency.js';

const record=v=>v&&typeof v==='object'&&!Array.isArray(v);
const pick=(value,keys)=>Object.fromEntries(keys.filter(k=>value?.[k]!==undefined).map(k=>[k,value[k]]));
const optionFields=['id','name','price_adjustment','type','group','is_default','is_active','is_available'];
function publicOption(option){
  if(!record(option)||option.is_active===false||option.is_available===false)return null;
  return pick(option,optionFields);
}
function publicProduct(product){
  if(product.is_active!==true||product.is_available===false||product.is_open_item===true||product.age_restricted===true||product.pricing_type==='weight')return null;
  const price=Number(product.price);
  if(!Number.isFinite(price)||price<0||price>999999.99||Math.abs(price*100-Math.round(price*100))>1e-5)return null;
  const result=pick(product,['id','merchant_id','name','description','image_url','category','department_id','pricing_type','tax_rate','tax_exempt','is_active','is_available']);
  result.price=price;
  result.modifiers=Array.isArray(product.modifiers)?product.modifiers.slice(0,100).map(publicOption).filter(Boolean):[];
  if(product.pizza_config?.enabled===true){
    try{result.pizza_config=validatePizzaConfig(product.pizza_config);}catch{return null;}
  }
  return result;
}
function demoAccess(req,merchant){
  if(merchant.is_demo!==true)return false;
  if(isDemoSession(req)&&req.merchantContext.merchant_id===merchant.id)return true;
  if(req.merchantPreview)return false;
  const p=parse(req.user?.profile);
  return req.user?.status==='active'&&['merchant_owner','merchant_admin','merchant_manager'].includes(req.user?.role)&&
    (req.user.merchant_id||p.merchant_id||p.merchantId)===merchant.id;
}
export function publicOnlineMenu(merchant,products,groups,{demo=false}={}){
  const settings=record(merchant.settings)?merchant.settings:{};
  const safeMerchant=pick(merchant,['id','business_name','display_name','logo_url']);
  safeMerchant.currency=merchantCurrency(merchant);
  safeMerchant.settings={
    ...pick(settings,['tax_rate']),
    online_ordering:pick(settings.online_ordering,['enabled','delivery_enabled','delivery_fee','allow_cash_payment','minimum_order_amount','estimated_prep_time']),
    solana_pay:pick(settings.solana_pay,['enabled','wallet_address','network','accepted_token','custom_token_mint']),
    loyalty_program:{enabled:settings.loyalty_program?.enabled===true},
    demo_session:demo,
  };
  const safeProducts=products.filter(p=>p.merchant_id===merchant.id).map(publicProduct).filter(Boolean);
  const productIds=new Set(safeProducts.map(p=>p.id)),departments=new Set(safeProducts.map(p=>p.department_id).filter(Boolean));
  const applies=g=>safeProducts.length>0&&(g.apply_to_all_products===true||Array.isArray(g.applies_to_product_ids)&&g.applies_to_product_ids.some(id=>productIds.has(id))||Array.isArray(g.applies_to_department_ids)&&g.applies_to_department_ids.some(id=>departments.has(id)));
  const safeGroups=groups.filter(g=>g.merchant_id===merchant.id&&g.is_active!==false&&g.is_available!==false&&applies(g)).map(g=>({
    ...pick(g,['id','merchant_id','name','selection_type','min_required','max_allowed','apply_to_all_products','applies_to_product_ids','applies_to_department_ids','is_active','is_available']),
    applies_to_product_ids:Array.isArray(g.applies_to_product_ids)?g.applies_to_product_ids.filter(id=>productIds.has(id)):[],
    applies_to_department_ids:Array.isArray(g.applies_to_department_ids)?g.applies_to_department_ids.filter(id=>departments.has(id)):[],
    options:Array.isArray(g.options)?g.options.slice(0,100).map(publicOption).filter(Boolean):[],
  }));
  return {success:true,merchant:safeMerchant,products:safeProducts,modifier_groups:safeGroups,demo};
}
export async function getOnlineMenuCatalog(req,{db=pool,deliver}={}){
  const id=req.params?.merchantId;
  if(typeof id!=='string'||!/^[-\w]{1,100}$/.test(id))throw fail(400,'Use the merchant’s online ordering link.');
  const merchant=await get(db,'Merchant',id),demo=merchant&&demoAccess(req,merchant);
  if(!merchant||merchant.status!=='active'||merchant.is_demo===true&&!demo||merchant.settings?.online_ordering?.enabled!==true)throw fail(404,'This merchant’s online menu is not available.');
  const records=async entity=>{
    const [rows]=await db.query("SELECT id,record_json FROM entity_records WHERE entity_name=? AND JSON_UNQUOTE(JSON_EXTRACT(record_json,'$.merchant_id'))=? ORDER BY created_at DESC LIMIT 2001",[entity,id]);
    if(rows.length>2000)throw fail(409,'This catalog needs merchant assistance.');
    return rows.map(r=>({...parse(r.record_json),id:r.id}));
  };
  const load=async()=>{
    const [products,groups]=await Promise.all([records('Product'),records('ModifierGroup')]);
    return publicOnlineMenu(merchant,products,groups,{demo:!!demo});
  };
  return !demo && deliver ? deliver(merchant,load,()=>publicOnlineMenu(merchant,[],[])) : load();
}
