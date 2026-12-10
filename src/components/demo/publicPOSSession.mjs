import {DEMO_PRODUCTS, demoTotals, MAX_QUANTITY, parseDemoCash} from './posDemoModel.mjs';

// This adapter is exclusively in memory. It does not know a merchant identity,
// API client, auth token, browser storage, wallet or terminal connection.
export const LOCAL_COMPLIANCE_RULES = async () => [];
export const DEMO_DEPARTMENTS = Object.freeze([
  {id:'sample-drinks',name:'Drinks',icon:'Coffee',color:'#2563eb'},
  {id:'sample-bakery',name:'Bakery',icon:'Cookie',color:'#9333ea'},
  {id:'sample-kitchen',name:'Main Courses',icon:'Pizza',color:'#ea580c'},
]);
const text = (value, max = 100) => String(value ?? '').trim().slice(0,max);
const stock = value => Number.isSafeInteger(Number(value)) ? Math.min(1000000,Math.max(0,Number(value))) : 0;
export function initialPublicSession() {
  return {
    products: DEMO_PRODUCTS.map((p,index) => ({...p, price:p.priceCents/100, itemTotal:p.priceCents/100,
      department:index < 3 ? 'Drinks' : index < 6 ? 'Bakery' : 'Main Courses',
      image_url:p.image || '/duc-token.png', sku:`SAMPLE-${index+1}`, barcode:'', stock_quantity:30 + index,
      low_stock_alert:5, is_active:true, tax_rate:0.075, modifiers:[], pricing_type:'fixed', pos_mode:['restaurant']})),
    merchant:{currency:'USD',business_name:'openTILL Demo Café',display_name:'openTILL Demo Café',settings:{currency:'USD',theme:'light',defaultPosView:'departments',
      tax_rate:0.075, kitchen_display:{enabled:true}, online_ordering:{enabled:true,allow_pickup:true,allow_delivery:false},
      hardware:{barcodeScanner:{enabled:false}},solana_pay:{enabled:false}, pricing_and_surcharge:{enable_dual_pricing:false}}},
    customers:[{id:'sample-customer-1',name:'Sample customer Alex',loyalty_points:120},{id:'sample-customer-2',name:'Sample customer Jordan',loyalty_points:80}],
    selectedCustomer:null, cart:[], discountPercent:0, orderType:'takeaway', saleNumber:1, completedSales:0, receipt:null,
    receipts:[], tickets:[], onlineOrders:[{id:'sample-online-1',order_number:'SAMPLE-ONLINE-001',customer_name:'Sample pickup customer',
      fulfillment_type:'pickup',items:[{product_id:'cheese-pizza',product_name:'Classic cheese pizza',quantity:1,item_total:12}],total:12.9}],
  };
}
export const publicTotals = state => demoTotals(state.cart,state.discountPercent,state.products);
export function publicCartItems(state) {
  return publicTotals(state).items.map(p => ({...p,itemTotal:p.priceCents/100,price:p.priceCents/100,modifiers:[]}));
}
export function publicSessionReducer(state,action) {
  if(action.type==='reset') return initialPublicSession();
  if(action.type==='cart.clear') return {...state,cart:[],discountPercent:0};
  if(action.type==='cart.add') {
    const product=state.products.find(p=>p.id===action.id && p.is_active);
    if(!product)return state;
    const found=state.cart.find(p=>p.id===product.id);
    if(found?.quantity>=MAX_QUANTITY)return state;
    return {...state,cart:found?state.cart.map(p=>p.id===product.id?{...p,quantity:p.quantity+1}:p):[...state.cart,{id:product.id,quantity:1}]};
  }
  if(action.type==='cart.quantity') {
    if(!Number.isInteger(action.quantity)||action.quantity<0||action.quantity>MAX_QUANTITY)return state;
    return {...state,cart:action.quantity===0?state.cart.filter(p=>p.id!==action.id):state.cart.map(p=>p.id===action.id?{...p,quantity:action.quantity}:p)};
  }
  if(action.type==='discount')return Number.isFinite(action.value)&&action.value>=0&&action.value<=100?{...state,discountPercent:Math.round(action.value*100)/100}:state;
  if(action.type==='customer.select')return {...state,selectedCustomer:state.customers.find(c=>c.id===action.id)||null};
  if(action.type==='customer.add') {
    if(!text(action.value?.name))return state;
    // Deliberately discard contact details: public samples have no customer data.
    return {...state,customers:[...state.customers,{id:`sample-customer-${state.customers.length+1}`,name:text(action.value.name),loyalty_points:0}]};
  }
  if(action.type==='merchant.save') {
    const values=action.value||{}; const incoming=values.settings||{};
    return {...state,merchant:{currency:'USD',business_name:text(values.business_name)||state.merchant.business_name,display_name:text(values.display_name)||state.merchant.display_name,
      settings:{...state.merchant.settings,theme:['light','dark','system'].includes(incoming.theme)?incoming.theme:state.merchant.settings.theme,
        defaultPosView:incoming.defaultPosView||state.merchant.settings.defaultPosView,enableOrderSounds:!!incoming.enableOrderSounds,
        autoLockMinutes:Number.isFinite(incoming.autoLockMinutes)?Math.max(0,incoming.autoLockMinutes):0,
        kitchen_display:{enabled:incoming.kitchen_display?.enabled!==false},
        online_ordering:{...state.merchant.settings.online_ordering,enabled:incoming.online_ordering?.enabled!==false},
        // Hardware and wallet controls remain visual samples, never connections.
      }}};
  }
  if(action.type==='product.save') {
    const value=action.value||{}, priceCents=Math.round(Number(value.price)*100);
    if(!text(value.name)||!Number.isSafeInteger(priceCents)||priceCents<0||priceCents>10000000)return state;
    const existing=state.products.find(p=>p.id===value.id), id=existing?.id||`sample-product-${state.products.length+1}`;
    const product={...(existing||{}),id,name:text(value.name),description:text(value.description,500),priceCents,price:priceCents/100,
      itemTotal:priceCents/100,department:text(value.department)||'Other',category:text(value.department)||'Other',sku:text(value.sku),
      stock_quantity:stock(value.stock_quantity),low_stock_alert:stock(value.low_stock_alert),
      image_url:existing?.image_url||'/duc-token.png',is_active:value.is_active!==false,tax_rate:0.075,modifiers:[],pricing_type:'fixed',pos_mode:['restaurant']};
    return {...state,products:existing?state.products.map(p=>p.id===id?product:p):[...state.products,product]};
  }
  if(action.type==='product.toggle')return {...state,products:state.products.map(p=>p.id===action.id?{...p,is_active:!p.is_active}:p)};
  if(action.type==='inventory.save')return {...state,products:state.products.map(p=>Number.isSafeInteger(action.values?.[p.id])&&action.values[p.id]>=0?{...p,stock_quantity:stock(action.values[p.id])}:p)};
  if(action.type==='kitchen.send') {
    if(!state.cart.length)return state;
    const totals=publicTotals(state), ticket={id:`sample-ticket-${state.tickets.length+1}`,order_number:`SAMPLE-TICKET-${state.saleNumber}`,status:'open',
      items:totals.items.map(p=>({product_id:p.id,product_name:p.name,quantity:p.quantity,item_total:p.lineCents/100})),total:totals.totalCents/100,cart:state.cart,discountPercent:state.discountPercent};
    return {...state,tickets:[...state.tickets,ticket],cart:[],discountPercent:0};
  }
  if(action.type==='ticket.load') {
    const ticket=state.tickets.find(t=>t.id===action.id);if(!ticket||state.cart.length)return state;
    return {...state,cart:ticket.cart,discountPercent:ticket.discountPercent,tickets:state.tickets.filter(t=>t.id!==action.id)};
  }
  if(action.type==='online.reject')return {...state,onlineOrders:state.onlineOrders.filter(t=>t.id!==action.id)};
  if(action.type==='online.accept') {
    const order=state.onlineOrders.find(t=>t.id===action.id);if(!order||state.cart.length)return state;
    return {...state,cart:order.items.map(p=>({id:p.product_id,quantity:p.quantity})),onlineOrders:state.onlineOrders.filter(t=>t.id!==action.id)};
  }
  if(action.type==='receipt.select')return {...state,receipt:state.receipts.find(r=>r.number===action.number)||state.receipt};
  if(action.type==='sale.complete') {
    if(!state.cart.length||!['cash','card','solana'].includes(action.method))return state;
    const totals=publicTotals(state),cashCents=action.method==='cash'?parseDemoCash(action.cashReceived):null;
    if(action.method==='cash'&&(cashCents===null||cashCents<totals.totalCents))return state;
    const receipt={...totals,number:`DEMO-${String(state.saleNumber).padStart(4,'0')}`,method:action.method,discountPercent:state.discountPercent,orderType:state.orderType,
      cashCents,changeCents:cashCents===null?0:cashCents-totals.totalCents,businessName:state.merchant.business_name};
    return {...state,receipt,receipts:[receipt,...state.receipts],cart:[],discountPercent:0,saleNumber:state.saleNumber+1,completedSales:state.completedSales+1};
  }
  return state;
}
