import QuickGuide from '@/components/support/QuickGuide';
import {useCallback, useEffect, useMemo, useReducer, useState} from 'react';
import {Link} from 'react-router-dom';
import {ArrowLeft, ArrowRight, Package, Plus, RotateCcw, Search, Settings, ReceiptText, LayoutGrid, List, HelpCircle} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Card,CardContent} from '@/components/ui/card';
import {Badge} from '@/components/ui/badge';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Tabs,TabsList,TabsTrigger,TabsContent} from '@/components/ui/tabs';
import {merchantEntryUrl} from '@/lib/merchantEntry';
import {signupReferral} from '@/lib/referralEntry';
import {useLanguage} from '@/lib/i18n/useLanguage';
import POSToolbar from '@/components/pos/POSToolbar';
import POSTables, {useTableView} from '@/components/pos/POSTables';
import POSMainLayout from '@/components/pos/POSMainLayout';
import DepartmentGrid from '@/components/pos/DepartmentGrid';
import OpenItemDialog from '@/components/pos/OpenItemDialog';
import {OnlineOrdersView,OpenTicketsView} from '@/components/pos/POSOrderViews';
import ApprovalScreen from '@/components/customer-display/ApprovalScreen';
import SystemMenuView,{SystemMenuTile} from '@/components/system-menu/SystemMenuView';
import {systemMenuItems} from '@/components/system-menu/systemMenuItems';
import SettingsShell from '@/components/settings/SettingsShell';
import GeneralTab from '@/components/settings/GeneralTab';
import ProductGrid from '@/components/products/ProductGrid';
import ProductForm from '@/components/products/ProductForm';
import InventoryManager from '@/components/products/InventoryManager';
import DemoCheckoutDialogs from '@/components/demo/DemoCheckoutDialogs';
import {demoMoney,parseDemoCash} from '@/components/demo/posDemoModel.mjs';
import {initialPublicSession,publicSessionReducer,publicTotals,publicCartItems,LOCAL_COMPLIANCE_RULES,DEMO_DEPARTMENTS} from '@/components/demo/publicPOSSession.mjs';

const SCREEN_NAMES=['POS','SystemMenu','Products','Inventory','Departments','Settings','Orders','OnlineOrders','Customers','CustomerDisplay','OpenTickets'];
const CATEGORIES=['selling','catalog','customers','payments','insights','platform'];
const INTERACTIVE_TILES=new Set(['pos','products','inventory','departments','settings','orders','online_orders','customers']);

export default function POSDemo({signupHref}) {
  const {t}=useLanguage();
  const [state,dispatch]=useReducer(publicSessionReducer,undefined,initialPublicSession);
  const [screen,setScreen]=useState('POS');
  const tableView=useTableView();
  const [isMobile,setIsMobile]=useState(()=>window.innerWidth<768);
  const [search,setSearch]=useState(''),[department,setDepartment]=useState('all'),[productView,setProductView]=useState('departments');
  const [table,setTable]=useState(''),[notice,setNotice]=useState(''),[info,setInfo]=useState(null);
  const [openItem,setOpenItem]=useState(false),[productEditor,setProductEditor]=useState(null),[catalogTab,setCatalogTab]=useState('grid');
  const [checkoutOpen,setCheckoutOpen]=useState(false),[receiptOpen,setReceiptOpen]=useState(false);
  const [method,setMethod]=useState('card'),[cashReceived,setCashReceived]=useState(''),[previewTheme,setPreviewTheme]=useState('light');
  const getStarted=signupHref||merchantEntryUrl(null,signupReferral());
  const totals=useMemo(()=>publicTotals(state),[state]),cart=useMemo(()=>publicCartItems(state),[state]);
  const posTotals={subtotal:(totals.subtotalCents/100).toFixed(2),discountAmount:(totals.discountCents/100).toFixed(2),taxAmount:(totals.taxCents/100).toFixed(2),cardTotal:totals.totalCents/100,cashTotal:totals.totalCents/100,ebtEligibleTotal:0};
  const cashCents=parseDemoCash(cashReceived),cashShort=method==='cash'&&(cashCents===null||cashCents<totals.totalCents);
  const previewThemeChange=useCallback(theme=>setPreviewTheme(theme),[]);
  const departments=useMemo(()=>[...new Set(state.products.filter(p=>p.is_active).map(p=>p.department))].map((name,index)=>DEMO_DEPARTMENTS.find(d=>d.name===name)||{id:`local-department-${index}`,name,icon:'Utensils',color:'#475569'}),[state.products]);
  const menuItems=systemMenuItems(t).filter(item=>!['advertise','mercury_invite','ai_website'].includes(item.id)).map(item=>({...item,external_url:undefined,badge:INTERACTIVE_TILES.has(item.id)?'Try it here':'Requires a merchant account'}));
  useEffect(()=>{const resize=()=>setIsMobile(window.innerWidth<768);window.addEventListener('resize',resize);return()=>window.removeEventListener('resize',resize);},[]);

  function navigate(path) {
    tableView.setOpen(false);
    const target=path.split('?')[0];
    if(SCREEN_NAMES.includes(target)){setScreen(target);setSearch('');if(target==='Inventory')setCatalogTab('inventory');window.scrollTo({top:0});}
    else {const item=menuItems.find(p=>p.path===path||p.path?.split('?')[0]===target);setInfo({title:item?.title||target,description:item?.description||'Explore this feature in your merchant account.'});}
  }
  function reset(){tableView.reset();dispatch({type:'reset'});setSearch('');setDepartment('all');setProductView('departments');setTable('');setScreen('POS');setCheckoutOpen(false);setReceiptOpen(false);setProductEditor(null);setInfo(null);setOpenItem(false);setPreviewTheme('light');setMethod('card');setCashReceived('');setNotice('Demo reset. All sample changes and receipts were cleared.');}
  function beginCheckout(){if(!state.cart.length)return;setCashReceived((totals.totalCents/100).toFixed(2));setCheckoutOpen(true);}
  function completeSale(){if(cashShort||!state.cart.length)return;dispatch({type:'sale.complete',method,cashReceived});setCheckoutOpen(false);setReceiptOpen(true);setNotice('Sample sale complete. No payment or order was sent.');}
  function addProduct(product){dispatch({type:'cart.add',id:product.id});setNotice(`${product.name} added to your sample order.`);}
  function saveProduct(value){dispatch({type:'product.save',value});setProductEditor(null);setNotice('Product saved to this demo only. Basic catalog fields are supported.');}
  function sampleCustomer(value){const customer={id:`sample-customer-${state.customers.length+1}`,name:value.name,loyalty_points:0};dispatch({type:'customer.add',value});setNotice('Sample customer added locally. Contact details were discarded.');return Promise.resolve(customer);}
  function sendToKitchen(){if(!state.cart.length)return;dispatch({type:'kitchen.send'});setNotice('Sample ticket saved locally. No kitchen device was contacted.');navigate('OpenTickets');}
  const filteredProducts=state.products.filter(p=>p.is_active&&(department==='all'||p.department===department)&&`${p.name} ${p.description} ${p.sku}`.toLowerCase().includes(search.toLowerCase()));
  const catalogProducts=state.products.filter(p=>`${p.name} ${p.department} ${p.sku}`.toLowerCase().includes(search.toLowerCase()));
  const settings=state.merchant.settings;
  const sampleOrder={order_number:`DEMO-${state.saleNumber}`,items:totals.items.map(p=>({product_name:p.name,quantity:p.quantity,item_total:p.lineCents/100})),subtotal:totals.subtotalCents/100,tax_amount:totals.taxCents/100,total:totals.totalCents/100};

  return <main className={previewTheme==='dark'?'dark':''}><div className="min-h-screen bg-gray-50 text-gray-900 dark:bg-gray-900 dark:text-white">
    <header className="border-b border-gray-200 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
      <div className="flex flex-wrap items-center justify-between gap-3"><Link to="/home" className="flex items-center gap-2 font-bold text-xl"><img src="/duc-token.png" width="32" height="32" alt=""/>openTILL</Link><div className="flex flex-wrap items-center gap-2"><Badge variant="outline" className="border-amber-400 bg-amber-50 text-amber-950">Public product demo</Badge> <QuickGuide topic="demo" /><Button variant="outline" size="sm" onClick={reset}><RotateCcw className="mr-2 h-4 w-4"/>Reset demo</Button><Button asChild size="sm"><Link to={getStarted}>Get started<ArrowRight className="ml-2 h-4 w-4"/></Link></Button></div></div>
      <nav aria-label="Demo navigation" className="mt-3 flex flex-wrap gap-2">{[['POS','POS'],['SystemMenu','System Menu'],['Products','Products'],['Settings','Settings'],['Orders','Receipts']].map(([id,label])=><Button key={id} size="sm" variant={screen===id?'default':'outline'} onClick={()=>navigate(id)} aria-current={screen===id?'page':undefined}>{label}</Button>)}<Button variant="ghost" size="sm" asChild><Link to="/UserGuide"><HelpCircle className="mr-1 h-4 w-4"/>User guide</Link></Button></nav>
    </header>
    <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-950"><strong>Actual openTILL screens with sample data.</strong> Changes stay in this page and reset on refresh. Payments, customer display and kitchen actions are simulations. Use fictional details. Sample tax: 7.5%.</div>
    {notice&&<div role="status" className="flex items-center justify-between gap-3 border-b border-blue-100 bg-blue-50 px-4 py-2 text-sm text-blue-900"><span>{notice}</span><button type="button" onClick={()=>setNotice('')} className="rounded px-2 py-1 font-semibold" aria-label="Dismiss notice">×</button></div>}

    {screen==='POS'&&<>
      <POSToolbar stationName="Demo station" cartCount={totals.itemCount} isDemo activeStaff={null} isMultiLocation={false} locations={[]}
        tablesOpen={tableView.open} onToggleTables={tableView.setOpen}
        viewMode="pos" setViewMode={value=>navigate(value==='online_orders'?'OnlineOrders':value==='open_tickets'?'OpenTickets':'POS')} isKitchenDisplayEnabled={settings.kitchen_display.enabled}
        openTicketsCount={state.tickets.length} onLoadOpenTickets={()=>{}} pendingOnlineOrdersCount={state.onlineOrders.length} onLoadPendingOnlineOrders={()=>{}}
        onOpenCustomerDisplay={()=>state.cart.length?navigate('CustomerDisplay'):setNotice('Add products first to preview the customer display.')} onOpenKitchenDisplay={()=>navigate('OpenTickets')}
        posProductView={productView} onBackToDepartments={()=>{setProductView('departments');setSearch('');setDepartment('all');}}
        customers={state.customers} selectedCustomer={state.selectedCustomer} onSelectCustomer={customer=>dispatch({type:'customer.select',id:customer?.id})} onCreateCustomer={sampleCustomer}
        posMode="restaurant" tableNumber={table} onTableNumberChange={setTable} onOpenItemDialog={()=>setOpenItem(true)} isCameraScannerEnabled={false} onSendToKitchen={sendToKitchen}
        onLock={()=>setNotice('Staff PIN locking requires your authenticated merchant account.')} onClockOut={()=>setInfo({title:'Staff security',description:'Your live POS requires authorized staff and PIN locking. The public demo has no staff account, PIN or merchant session.'})} onNavigate={navigate}/>
      {tableView.open?<POSTables demo view={tableView} tableNumber={table} onUse={number=>{setTable(number);tableView.setOpen(false);}}/>:<>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-white px-4 py-2 text-xs text-gray-500 dark:bg-gray-800"><span>{state.merchant.business_name} · sample prices in USD</span><div className="flex gap-3"><button type="button" onClick={()=>{setProductView('products');setDepartment('all');}}>All products</button><button type="button" disabled={!state.cart.length} onClick={()=>dispatch({type:'cart.clear'})}>Clear order</button></div></div>
      <POSMainLayout isMobile={isMobile} cart={cart} onUpdateQuantity={(index,quantity)=>dispatch({type:'cart.quantity',id:cart[index]?.id,quantity})} onRemoveItem={index=>dispatch({type:'cart.quantity',id:cart[index]?.id,quantity:0})}
        discountPercent={state.discountPercent} onDiscountChange={value=>dispatch({type:'discount',value})} totals={posTotals} onCheckout={beginCheckout} onSendToKitchen={sendToKitchen} selectedCustomer={state.selectedCustomer} settings={settings}
        searchTerm={search} onSearchChange={value=>{setSearch(value);if(value)setProductView('products');}} posProductView={productView} departments={departments} onSelectDepartment={name=>{setDepartment(name);setProductView('products');}}
        filteredProducts={filteredProducts} onAddToCart={addProduct} posMode="restaurant" loadComplianceRules={LOCAL_COMPLIANCE_RULES}/>
      </>}
    </>}

    {screen==='SystemMenu'&&<SystemMenuView t={t} user={null} showStats setupBanner={false}
      stats={{pendingOrders:state.onlineOrders.length,lowStockItems:state.products.filter(p=>p.is_active&&p.stock_quantity<=p.low_stock_alert).length,openTickets:state.tickets.length,todaySales:(state.receipts.reduce((sum,r)=>sum+r.totalCents,0)/100).toFixed(2)}}
      CATEGORIES={CATEGORIES.map(id=>({id,label:t(`menu.cat${id.charAt(0).toUpperCase()+id.slice(1)}`)}))} visibleItems={menuItems} renderTile={item=><SystemMenuTile key={item.id} item={item} onNavigate={navigate}/>} handleNavigate={navigate}
      community={<p className="text-sm text-gray-500">Explore the same menu used by merchants. Badges identify the basic tools available in this public demo.</p>}/>}

    {screen==='Settings'&&<SettingsShell t={t} merchant={state.merchant} user={null} tabs={[{id:'general',label:t('settings.tabGeneral'),icon:Settings}]} activeTab="general" setActiveTab={()=>{}} onBack={()=>navigate('SystemMenu')}
      notice={<p className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">These are the real General settings controls. Saves affect this sample page only. Theme, store name and kitchen visibility can be tried here; hardware, staff security and payment connections require your own merchant account.</p>}>
      <GeneralTab merchant={state.merchant} saving={false} onPreviewTheme={previewThemeChange} onSave={async value=>{dispatch({type:'merchant.save',value});setNotice('General settings saved to this demo only.');}}/>
    </SettingsShell>}

    {['Products','Inventory'].includes(screen)&&<section className="min-h-screen bg-gray-50 p-4 md:p-6 dark:bg-gray-900">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><div><h1 className="flex items-center gap-2 text-3xl font-bold"><Package className="h-8 w-8 text-purple-600"/>{t('products.title')}</h1><p className="mt-2 text-sm text-gray-500">{t('products.subtitle')} · sample catalog</p></div><Button onClick={()=>setProductEditor({})}><Plus className="mr-2 h-4 w-4"/>{t('products.addProduct')}</Button></div>
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">{[['Active products',state.products.filter(p=>p.is_active).length],['Low stock',state.products.filter(p=>p.stock_quantity<=p.low_stock_alert).length],['Archived',state.products.filter(p=>!p.is_active).length],['Inventory value',demoMoney(state.products.reduce((sum,p)=>sum+p.priceCents*p.stock_quantity,0))]].map(([label,value])=><Card key={label}><CardContent className="p-4"><p className="text-sm text-gray-500">{label}</p><p className="mt-1 text-xl font-bold">{value}</p></CardContent></Card>)}</div>
      <Tabs value={catalogTab} onValueChange={setCatalogTab}><Card className="mb-5"><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4"><div className="relative flex-1"><Search className="absolute left-3 top-3 h-4 w-4 text-gray-400"/><Input aria-label="Search sample catalog" className="pl-10" value={search} onChange={e=>setSearch(e.target.value)} placeholder={t('products.searchPlaceholder')}/></div><TabsList><TabsTrigger value="grid"><LayoutGrid className="mr-2 h-4 w-4"/>{t('products.gridView')}</TabsTrigger><TabsTrigger value="inventory"><List className="mr-2 h-4 w-4"/>Inventory</TabsTrigger></TabsList></CardContent></Card>
        <TabsContent value="grid"><ProductGrid products={catalogProducts} onEdit={setProductEditor} onToggleActive={product=>dispatch({type:'product.toggle',id:product.id})}/></TabsContent>
        <TabsContent value="inventory"><InventoryManager products={catalogProducts} onUpdateStock={values=>{dispatch({type:'inventory.save',values});setNotice('Stock levels saved to this sample catalog.');}}/></TabsContent>
      </Tabs>
    </section>}
    {screen==='Departments'&&<section className="p-4 md:p-8"><h1 className="mb-5 text-3xl font-bold">Departments</h1><p className="mb-5 text-sm text-gray-500">Select a department to see its products in the POS. Edit a product’s department in Products.</p><DepartmentGrid departments={departments} onSelectDepartment={name=>{navigate('POS');setDepartment(name);setProductView('products');}}/></section>}
    {screen==='OnlineOrders'&&<OnlineOrdersView isDemo={false} orders={state.onlineOrders} onBack={()=>navigate('POS')} onAccept={order=>{if(state.cart.length){setNotice('Clear or finish the current cart before accepting a sample order.');return;}dispatch({type:'online.accept',id:order.id});navigate('POS');setNotice('Sample pickup order loaded into your cart.');}} onReject={order=>dispatch({type:'online.reject',id:order.id})}/>}
    {screen==='OpenTickets'&&<OpenTicketsView isDemo={false} tickets={state.tickets} onBack={()=>navigate('POS')} onProcessPayment={ticket=>{if(state.cart.length){setNotice('Clear or finish the current cart before loading a ticket.');return;}dispatch({type:'ticket.load',id:ticket.id});navigate('POS');setNotice('Sample ticket loaded. Use Pay to try checkout.');}}/>}
    {screen==='CustomerDisplay'&&<ApprovalScreen order={sampleOrder} settings={settings} onApprove={async()=>{navigate('POS');beginCheckout();}}/>}
    {screen==='Customers'&&<section className="p-4 md:p-8"><h1 className="mb-3 text-3xl font-bold">Sample customers</h1><p className="mb-5 text-sm text-gray-500">Choose a sample customer from the real customer selector on the POS toolbar. New names stay in this page; email and phone are discarded.</p><div className="grid gap-3 md:grid-cols-3">{state.customers.map(customer=><Card key={customer.id}><CardContent className="p-5"><h2 className="font-semibold">{customer.name}</h2><p className="my-2 text-sm">{customer.loyalty_points} sample points</p><Button onClick={()=>{dispatch({type:'customer.select',id:customer.id});navigate('POS');}}>Select for sample order</Button></CardContent></Card>)}</div></section>}
    {screen==='Orders'&&<section className="p-4 md:p-8"><h1 className="mb-3 flex items-center gap-2 text-3xl font-bold"><ReceiptText/>Demo receipts</h1><p className="mb-5 text-sm text-gray-500">Only sales completed in this page appear here. Reset or refresh clears them.</p>{state.receipts.length?<div className="grid gap-4 md:grid-cols-3">{state.receipts.map(receipt=><Card key={receipt.number}><CardContent className="p-5"><h2 className="font-semibold">{receipt.number}</h2><p className="my-3 text-2xl font-bold">{demoMoney(receipt.totalCents)}</p><p className="mb-3 text-sm">Simulated {receipt.method} · no real payment</p><Button variant="outline" onClick={()=>{dispatch({type:'receipt.select',number:receipt.number});setReceiptOpen(true);}}>View / print sample</Button></CardContent></Card>)}</div>:<Card><CardContent className="p-8 text-center"><p className="mb-4">Complete a sample sale to create a receipt.</p><Button onClick={()=>navigate('POS')}>Go to POS</Button></CardContent></Card>}</section>}

    <OpenItemDialog isOpen={openItem} onClose={()=>setOpenItem(false)} onAddItem={value=>{const id=`sample-product-${state.products.length+1}`;dispatch({type:'product.save',value:{...value,department:'Other',is_active:true}});dispatch({type:'cart.add',id});setNotice('Open item added locally.');}}/>
    <Dialog open={productEditor!==null} onOpenChange={open=>{if(!open)setProductEditor(null);}}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle>{productEditor?.id?'Edit sample product':'Add sample product'}</DialogTitle><DialogDescription>Real product form. The public demo saves name, price, description, department, SKU, stock and active status. Advanced restrictions, modifiers, image URLs and weight settings require a merchant account.</DialogDescription></DialogHeader>{productEditor&&<ProductForm key={productEditor.id||'new'} product={productEditor.id?productEditor:undefined} posMode="restaurant" onSaveLocal={saveProduct} onCancel={()=>setProductEditor(null)}/>}</DialogContent></Dialog>
    <DemoCheckoutDialogs state={state} totals={totals} checkoutOpen={checkoutOpen} setCheckoutOpen={setCheckoutOpen} receiptOpen={receiptOpen} setReceiptOpen={setReceiptOpen} method={method} setMethod={setMethod} cashReceived={cashReceived} setCashReceived={setCashReceived} cashCents={cashCents} cashShort={cashShort} completeSale={completeSale}/>
    <Dialog open={!!info} onOpenChange={open=>{if(!open)setInfo(null);}}><DialogContent><DialogHeader><DialogTitle>{info?.title}</DialogTitle><DialogDescription>{info?.description}</DialogDescription></DialogHeader><p className="text-sm leading-6 text-gray-600">This part of openTILL needs your merchant account, feature activation or a connected service. The public demo includes POS, System Menu, basic catalog and inventory, General settings, sample tickets, online-order acceptance and receipts.</p><Button asChild><Link to={getStarted}>Set up your store<ArrowRight className="ml-2 h-4 w-4"/></Link></Button></DialogContent></Dialog>
    <footer className="flex flex-wrap justify-between gap-3 border-t bg-white p-4 text-sm dark:bg-gray-800"><Link to="/home" className="inline-flex items-center gap-2"><ArrowLeft className="h-4 w-4"/>Back to website</Link><span>Sample data · no real payments</span><Link to={getStarted} className="font-semibold text-blue-700">Get started with openTILL →</Link></footer>
  </div></main>;
}
