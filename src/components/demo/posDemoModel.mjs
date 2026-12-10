export const SAMPLE_TAX_BPS = 750;
export const MAX_QUANTITY = 99;
export const DEMO_METHODS = Object.freeze(['cash', 'card', 'solana']);
export const DEMO_CATEGORIES = Object.freeze(['All products', 'Coffee & tea', 'Bakery', 'Kitchen']);

// Public fictional catalog. Nothing is read from a merchant or payment account.
export const DEMO_PRODUCTS = Object.freeze([
  {id:'cappuccino', name:'Cappuccino', description:'Espresso · velvety milk', category:'Coffee & tea', priceCents:450, art:'coffee', color:'amber'},
  {id:'iced-latte', name:'Iced oat latte', description:'Oat milk · over ice', category:'Coffee & tea', priceCents:575, art:'iced', color:'sand'},
  {id:'matcha', name:'Matcha latte', description:'Green tea · smooth & creamy', category:'Coffee & tea', priceCents:525, art:'matcha', color:'green'},
  {id:'croissant', name:'Butter croissant', description:'Golden · flaky · baked daily', category:'Bakery', priceCents:375, art:'croissant', color:'gold'},
  {id:'cookie', name:'Chocolate cookie', description:'Dark chocolate · sea salt', category:'Bakery', priceCents:300, art:'cookie', color:'pink'},
  {id:'muffin', name:'Blueberry muffin', description:'Berry-filled · buttery crumb', category:'Bakery', priceCents:425, art:'muffin', color:'lavender'},
  {id:'cheese-pizza', name:'Classic cheese pizza', description:'Mozzarella · tomato · basil', category:'Kitchen', priceCents:1200, art:'pizza', color:'red', image:'/pizza/cheese-pizza-v1.png'},
  {id:'tomato-pizza', name:'Garden tomato pizza', description:'Tomato · herbs · olive oil', category:'Kitchen', priceCents:1100, art:'pizza', color:'green', image:'/pizza/tomato-pizza-v1.png'},
].map(Object.freeze));

const catalog = new Map(DEMO_PRODUCTS.map(product => [product.id, product]));
export const demoProduct = id => catalog.get(id) || null;
export const demoMoney = cents => new Intl.NumberFormat('en-US', {style:'currency', currency:'USD'}).format(cents / 100);
export const initialDemoState = () => ({cart:[], discountPercent:0, orderType:'takeaway', saleNumber:1, completedSales:0, receipt:null});

export function demoTotals(cart, discountPercent = 0, products = DEMO_PRODUCTS) {
  if (!Array.isArray(cart) || cart.length > products.length || !Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) throw new Error('Invalid demo cart');
  const localCatalog = new Map(products.map(product => [product.id, product]));
  const ids = new Set();
  const items = cart.map(line => {
    const product = localCatalog.get(line?.id);
    if (!product || !Number.isSafeInteger(product.priceCents) || product.priceCents < 0 || ids.has(product.id) || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > MAX_QUANTITY) throw new Error('Invalid demo item');
    ids.add(product.id);
    return {...product, quantity:line.quantity, lineCents:product.priceCents * line.quantity};
  });
  const subtotalCents = items.reduce((sum, line) => sum + line.lineCents, 0);
  const discountCents = Math.round(subtotalCents * discountPercent / 100);
  const taxCents = Math.round((subtotalCents - discountCents) * SAMPLE_TAX_BPS / 10000);
  return {items, itemCount:items.reduce((sum, item) => sum + item.quantity, 0), subtotalCents, discountCents, taxCents, totalCents:subtotalCents - discountCents + taxCents};
}

export function parseDemoCash(value) {
  if (typeof value !== 'string' || !/^\d{1,7}(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [dollars, fraction = ''] = value.trim().split('.');
  const cents = Number(dollars) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function demoReducer(state, action) {
  if (action.type === 'reset') return initialDemoState();
  if (action.type === 'clear') return {...state, cart:[], discountPercent:0};
  if (action.type === 'discount') return [0, 10].includes(action.value) ? {...state, discountPercent:action.value} : state;
  if (action.type === 'orderType') return ['takeaway', 'dine-in'].includes(action.value) ? {...state, orderType:action.value} : state;
  if (action.type === 'add') {
    if (!demoProduct(action.id)) return state;
    const found = state.cart.find(line => line.id === action.id);
    if (found?.quantity >= MAX_QUANTITY) return state;
    return {...state, cart:found ? state.cart.map(line => line.id === action.id ? {...line, quantity:line.quantity + 1} : line) : [...state.cart, {id:action.id, quantity:1}]};
  }
  if (action.type === 'quantity') {
    if (!Number.isInteger(action.value) || action.value < 0 || action.value > MAX_QUANTITY) return state;
    return {...state, cart:action.value === 0 ? state.cart.filter(line => line.id !== action.id) : state.cart.map(line => line.id === action.id ? {...line, quantity:action.value} : line)};
  }
  if (action.type === 'complete') {
    if (!DEMO_METHODS.includes(action.method) || !state.cart.length) return state;
    const totals = demoTotals(state.cart, state.discountPercent);
    const cashCents = action.method === 'cash' ? parseDemoCash(action.cashReceived) : null;
    if (action.method === 'cash' && (cashCents === null || cashCents < totals.totalCents)) return state;
    const receipt = {number:`DEMO-${String(state.saleNumber).padStart(4, '0')}`, orderType:state.orderType, method:action.method,
      discountPercent:state.discountPercent, ...totals, cashCents, changeCents:cashCents === null ? 0 : cashCents - totals.totalCents};
    return {...state, cart:[], discountPercent:0, saleNumber:state.saleNumber + 1, completedSales:state.completedSales + 1, receipt};
  }
  return state;
}

const escape = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
export function demoReceiptMarkup(receipt) {
  if (!receipt) return '';
  const methodName = receipt.method === 'solana' ? 'Solana Pay' : receipt.method === 'cash' ? 'cash' : 'card terminal';
  const row = (label, value) => `<div class="row"><span>${escape(label)}</span><strong>${escape(demoMoney(value))}</strong></div>`;
  return `<h1>openTILL</h1><p>${escape(receipt.businessName || 'Corner Café')} · sample store<br>${escape(receipt.number)} · ${receipt.orderType === 'dine-in' ? 'Dine in' : 'Takeaway'}</p><p class="demo">DEMO RECEIPT<br>NO REAL PAYMENT</p><hr>${receipt.items.map(item => row(`${item.quantity} × ${item.name}`, item.lineCents)).join('')}<hr>${row('Subtotal', receipt.subtotalCents)}${receipt.discountCents ? row(`Sample discount (${receipt.discountPercent}%)`, -receipt.discountCents) : ''}${row('Sample tax (7.5%)', receipt.taxCents)}${row('Demo total · USD', receipt.totalCents)}<hr><p>Simulated ${methodName} payment</p>${receipt.cashCents !== null ? row('Cash received', receipt.cashCents) + row('Change', receipt.changeCents) : ''}<p class="small">Fictional prices and tax for exploration only.<br>No money moved and no order was submitted.<br>main.opentill.io/posdemo</p>`;
}
