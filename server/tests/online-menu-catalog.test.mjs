import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {getOnlineMenuCatalog,publicOnlineMenu} from '../online-menu-catalog.js';
import pool from '../db.js';
import {examplePizzaConfig} from '../../shared/pizza.js';
after(()=>pool.end());
const merchant={id:'merchant-a',status:'active',business_name:'Public cafe',owner_email:'private@example.test',api_secret:'hidden',settings:{tax_rate:0,staff_pin:'hidden',payment_gateways:{secret:'hidden'},hardware:{password:'hidden'},online_ordering:{enabled:true,delivery_enabled:true,delivery_fee:0,allow_cash_payment:true,private_note:'hidden'},solana_pay:{enabled:true,wallet_address:'public-wallet',accepted_token:'USDC',network:'mainnet',rpc_url:'hidden-key'},loyalty_program:{enabled:true,secret:'hidden'}}};
const product={id:'item-a',merchant_id:'merchant-a',name:'Pizza',price:10,is_active:true,cost:3,supplier_account:'hidden',modifiers:[{id:'extra',name:'Extra',price_adjustment:1,is_default:true,secret:'hidden'}],pizza_config:{...examplePizzaConfig,private_note:'hidden'}};
const group={id:'group-a',merchant_id:'merchant-a',name:'Choose',selection_type:'single',min_required:1,max_allowed:1,apply_to_all_products:true,private_note:'hidden',options:[{id:'choice',name:'Choice',price_adjustment:0,cost:2,secret:'hidden'}]};
function fixture(m=merchant,products=[product],groups=[group]){
  const queries=[];
  return {queries,query:async(sql,params)=>{
    queries.push({sql,params});
    assert.match(sql,/^SELECT /);
    if(params[0]==='Merchant')return [[...(m&&m.id===params[1]?[{id:m.id,record_json:m}]:[])]];
    assert.match(sql,/JSON_UNQUOTE\(JSON_EXTRACT\(record_json,'\$\.merchant_id'\)\)=\?/);
    assert.equal(params[1],'merchant-a');
    return [(params[0]==='Product'?products:groups).map(r=>({id:r.id,record_json:r}))];
  }};
}
test('anonymous menu is explicitly merchant scoped and publishes only checkout catalog fields',async()=>{
  const db=fixture(merchant,[product,{...product,id:'foreign',merchant_id:'merchant-b'}],[group,{...group,id:'foreign-group',merchant_id:'merchant-b'}]);
  const result=await getOnlineMenuCatalog({params:{merchantId:'merchant-a'}},{db});
  assert.equal(result.merchant.id,'merchant-a');assert.equal(result.products.length,1);assert.equal(result.modifier_groups.length,1);
  assert.equal(result.merchant.settings.tax_rate,0);assert.equal(result.merchant.settings.online_ordering.delivery_fee,0);
  assert.equal(result.products[0].modifiers[0].is_default,true);
  assert.equal(result.products[0].pizza_config.enabled,true);assert.equal(result.demo,false);
  assert.doesNotMatch(JSON.stringify(result),/hidden|private|supplier|owner_email|rpc_url|staff_pin|\"cost\"|foreign/);
  assert.equal(db.queries.length,3);
});
test('missing merchant identity never falls back to another catalog',async()=>{
  for(const value of [undefined,'','../merchant-a','a'.repeat(101)]){
    const db=fixture();await assert.rejects(getOnlineMenuCatalog({params:{merchantId:value}},{db}),e=>e.status===400);assert.equal(db.queries.length,0);
  }
});
test('disabled, inactive, nonexistent and anonymous demo menus are not public',async()=>{
  for(const m of [null,{...merchant,status:'inactive'},{...merchant,is_demo:true},{...merchant,settings:{online_ordering:{enabled:false}}}]){
    const db=fixture(m);await assert.rejects(getOnlineMenuCatalog({params:{merchantId:'merchant-a'}},{db}),e=>e.status===404);assert.equal(db.queries.length,1);
  }
});
test('demo catalog access requires the actual merchant owner context, never a browser demo flag',async()=>{
  const m={...merchant,is_demo:true};
  for(const user of [{role:'customer',status:'active',merchant_id:'merchant-a'},{role:'merchant_owner',status:'active',merchant_id:'merchant-b'},{role:'merchant_owner',status:'suspended',merchant_id:'merchant-a'},{demo_session:true}]){
    await assert.rejects(getOnlineMenuCatalog({params:{merchantId:m.id},user},{db:fixture(m)}),e=>e.status===404);
  }
  const result=await getOnlineMenuCatalog({params:{merchantId:m.id},user:{role:'merchant_owner',status:'active',profile:{merchant_id:m.id}}},{db:fixture(m)});
  assert.equal(result.demo,true);assert.equal(result.merchant.settings.demo_session,true);
  await assert.rejects(getOnlineMenuCatalog({params:{merchantId:m.id},merchantPreview:true,merchantContext:{merchant_id:'merchant-b',is_demo:true,mode:'full'},actor:{role:'super_admin'}},{db:fixture(m)}),e=>e.status===404);
});
test('private or assisted-sale items and inactive options are excluded',()=>{
  const variants=[{is_active:false},{is_available:false},{is_open_item:true},{age_restricted:true},{pricing_type:'weight'},{price:-1},{price:'NaN'},{price:1.005},{pizza_config:{enabled:true}}];
  const result=publicOnlineMenu(merchant,[product,...variants.map((change,i)=>({...product,id:'bad-'+i,...change}))],[{...group,options:[group.options[0],{id:'off',name:'Off',is_active:false}]}]);
  assert.deepEqual(result.products.map(p=>p.id),['item-a']);assert.equal(result.modifier_groups[0].options.length,1);
});

test('modifier groups and applicability IDs only describe published online products',()=>{
  const visible={...product,department_id:'public-dept'};
  const groups=[
    {...group,id:'by-product',apply_to_all_products:false,applies_to_product_ids:['item-a','private-item']},
    {...group,id:'by-department',apply_to_all_products:false,applies_to_department_ids:['public-dept','private-dept']},
    {...group,id:'private-only',name:'Private menu options',apply_to_all_products:false,applies_to_product_ids:['private-item']},
  ];
  const result=publicOnlineMenu(merchant,[visible,{...product,id:'private-item',is_active:false}],groups);
  assert.deepEqual(result.modifier_groups.map(g=>g.id),['by-product','by-department']);
  assert.doesNotMatch(JSON.stringify(result),/private-item|private-dept|Private menu options/);
  assert.deepEqual(publicOnlineMenu(merchant,[],[group]).modifier_groups,[]);
});
