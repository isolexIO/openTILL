import test from 'node:test';import assert from 'node:assert/strict';
import {quotePizza,validatePizzaConfig,defaultPizzaSelection,examplePizzaConfig} from '../../shared/pizza.js';
import {simulatePump,freshPumps,exampleGrades,validateForecourtConfiguration} from '../../shared/forecourt.js';
import {executePhysicalCommand} from '../forecourt-adapters.js';
import {pizzaOrderValidation,verticalScope} from '../vertical-routes.js';import pool from '../db.js';
import {after} from 'node:test';after(async()=>{await pool.end();});
const product={id:'p1',merchant_id:'m1',name:'Pizza',price:12,pizza_config:examplePizzaConfig};
test('pizza whole and half pricing uses only merchant cents, charges extra twice and is deterministic',()=>{
 const s=defaultPizzaSelection(product.pizza_config);assert.equal(quotePizza(product,s).total_cents,1200);
 const a=quotePizza(product,{...s,size:'large',toppings:[{id:'pepperoni',side:'left',portion:2},{id:'mushroom',side:'whole',portion:1}]});assert.equal(a.total_cents,1950);assert.equal(a.modifier.price_adjustment,7.5);assert.match(a.modifier.name,/Pepperoni \(left, extra\)/);assert.equal(a.selection.toppings[0].id,'mushroom');
 assert.equal(quotePizza(product,{...s,toppings:[{id:'pepperoni',side:'whole',portion:1}]}).total_cents,1400);assert.equal(quotePizza(product,{...s,toppings:[{id:'pepperoni',side:'right',portion:1}]}).total_cents,1300);
});
test('pizza rejects unsupported, duplicate or forged selections and invalid merchant configuration',()=>{
 const s=defaultPizzaSelection(product.pizza_config);for(const bad of [{...s,size:'missing'},{...s,unit_price:0},{...s,toppings:[{id:'pepperoni',side:'whole',portion:0}]},{...s,toppings:[{id:'missing',side:'whole',portion:1}]},{...s,toppings:[{id:'pepperoni',side:'left',portion:1},{id:'pepperoni',side:'right',portion:1}]}])assert.throws(()=>quotePizza(product,bad));
 assert.throws(()=>validatePizzaConfig({...examplePizzaConfig,toppings:[{...examplePizzaConfig.toppings[0],half_cents:-1}]}));assert.throws(()=>quotePizza({...product,price:1.001},s));assert.throws(()=>quotePizza({...product,pizza_config:{...examplePizzaConfig,enabled:false}},s));
});
test('pizza order validation reprices from scoped product catalog, rejects stripped markers and forged totals',async()=>{
 const q=quotePizza(product,defaultPizzaSelection(product.pizza_config)),db={query:async(sql,args)=>{assert.equal(args[0],'m1');assert.match(sql,/merchant_id/);return [[{id:'p1',record_json:product}]];}};
 const validate=pizzaOrderValidation(db);async function run(item,merchant='m1'){const req={method:'POST',path:'/api/entities/Order',user:{id:'u1',role:'merchant_owner',profile:{merchant_id:'m1'}},body:{merchant_id:merchant,items:[item]}};let error;await validate(req,{},e=>{error=e;});return {error,item:req.body.items[0]};}
 const good={product_id:'p1',product_name:'Forged name',quantity:2,unit_price:12,item_total:24,modifiers:[{...q.modifier,name:'Forged label',price_adjustment:-100}]};const ok=await run(good);assert.ifError(ok.error);assert.equal(ok.item.product_name,'Pizza');assert.equal(ok.item.modifiers[0].price_adjustment,0);assert.ok(!ok.item.modifiers[0].name.includes('Forged'));
 for(const item of [{...good,modifiers:[]},{...good,item_total:.01},{...good,unit_price:.01},{...good,quantity:-1},{...good,modifiers:[{...q.modifier,configuration_version:99}]}])assert.equal((await run(item)).error?.status,409);
 assert.equal((await run(good,'m2')).error?.status,403);
});
test('preview scope cannot use another merchant even with a root actor',()=>{assert.throws(()=>verticalScope({user:{role:'root_admin'},merchantPreview:true,merchantContext:{merchant_id:'m1'}},'m2'),e=>e.status===403);});
test('pump simulator enforces state, preset cap, immutable per-session grade price and once-only completed sales',()=>{
 let p=freshPumps(1)[0];assert.throws(()=>simulatePump(p,{operation:'dispense',volume_milligallons:500},exampleGrades,'s'));
 p=simulatePump(p,{operation:'authorize',grade_id:'regular',preset_cents:1000},exampleGrades,'s1').pump;assert.equal(p.state,'authorized');assert.throws(()=>simulatePump(p,{operation:'authorize',grade_id:'regular',preset_cents:1000},exampleGrades,'s2'));
 const first=simulatePump(p,{operation:'dispense',volume_milligallons:500},[{...exampleGrades[0],price_mills:9999}],'unused');p=first.pump;assert.equal(p.amount_cents,175);assert.equal(p.price_mills,3499);assert.equal(first.sale,null);
 const final=simulatePump(p,{operation:'dispense',volume_milligallons:5000},exampleGrades,'unused');p=final.pump;assert.equal(p.state,'completed');assert.ok(p.amount_cents<=1000);assert.equal(final.sale.id,'s1');assert.equal(final.sale.payment_status,'not_a_payment');assert.equal(final.sale.simulation,true);assert.throws(()=>simulatePump(p,{operation:'dispense',volume_milligallons:1},exampleGrades,'s3'));
 const cleared=simulatePump(p,{operation:'clear'},exampleGrades,'s');assert.equal(cleared.pump.state,'idle');assert.equal(cleared.sale,null);
});
test('forecourt setup and adapters cannot enable live physical pump control or accept unsafe commands',async()=>{
 const cfg={vendor:'verifone_commander',mode:'simulator',pump_count:4,grades:exampleGrades};assert.equal(validateForecourtConfiguration(cfg).pump_count,4);
 for(const bad of [{...cfg,mode:'live'},{...cfg,vendor:'browser-url'},{...cfg,pump_count:25},{...cfg,grades:[{id:'x',name:'Fuel',price_mills:-1}]}])assert.throws(()=>validateForecourtConfiguration(bad));
 for(const vendor of ['verifone_commander','gilbarco_passport'])await assert.rejects(executePhysicalCommand(vendor),e=>e.code==='FORECOURT_ADAPTER_NOT_ACTIVE'&&e.status===503);
 assert.throws(()=>simulatePump(freshPumps(1)[0],{operation:'emergency_override'},exampleGrades,'s'));
});
