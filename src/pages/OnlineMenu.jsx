import MoonPayCommerceCheckout from '@/components/payment/MoonPayCommerceCheckout';
import DUCPrice from '@/components/shared/DUCPrice';
import {formatMoney,merchantCurrency,orderCurrency} from '../../shared/currency.js';
import {merchantAcceptsDUC} from '@/lib/ducPricing';
import useMerchantPayments from '@/hooks/useMerchantPayments';
import PayPalCheckout from '@/components/payment/PayPalCheckout';
import {useRef} from 'react';
import NorthCheckout from '@/components/payment/NorthCheckout';
import React, { useState, useEffect, useMemo, useCallback } from "react";
import {useLocation} from 'react-router-dom';
import { openTILL } from "@/api/openTILLClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Label } from "@/components/ui/label";
import {
  ShoppingCart,
  Plus,
  Minus,
  Heart,
  Car,
  Store,
  UtensilsCrossed,
  CheckCircle,
  Loader2,
  DollarSign
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import OnlineMenuOptions, {onlineProductGroups} from '../components/online-menu/OnlineMenuOptions';
import SolanaPayScreen from '../components/customer-display/SolanaPayScreen';
import LoyaltyWidget from '../components/online-menu/LoyaltyWidget';

const ProductCard = ({ product, onAddToCart, onToggleFavorite, isFavorite, acceptsDUC=false, currency='USD' }) => {
  return (
    <Card className="overflow-hidden hover:shadow-lg transition-shadow group dark:bg-gray-900 dark:border-gray-700">
      <div className="aspect-video bg-gray-200 dark:bg-gray-700 relative cursor-pointer" onClick={() => onAddToCart(product)}>
        {product.image_url ? <img
          src={product.image_url}
          alt={product.name}
          className="w-full h-full object-cover"
        /> : <div className="flex h-full items-center justify-center"><UtensilsCrossed className="h-12 w-12 text-slate-400" aria-hidden="true"/></div>}
        <Button
          variant="ghost"
          size="icon"
          className="absolute top-2 right-2 bg-white/80 dark:bg-gray-800/80 hover:bg-white dark:hover:bg-gray-800 rounded-full"
          onClick={(e) => { e.stopPropagation(); onToggleFavorite(product.id); }}
        >
          <Heart className={`w-5 h-5 transition-all ${isFavorite ? 'text-red-500 fill-red-500' : 'text-gray-600 dark:text-gray-300'}`} />
        </Button>
      </div>
      <CardContent className="p-4">
        <div className="flex justify-between items-start mb-2">
          <h3 className="font-semibold text-lg text-gray-900 dark:text-white">{product.name}</h3>
          <span className="font-bold text-lg text-green-600 dark:text-green-400">
            {acceptsDUC && currency==='USD' ? <DUCPrice usd={product.price}/> : formatMoney(product.price,currency)}
          </span>
        </div>
        {product.description && (
          <p className="text-gray-600 dark:text-gray-300 text-sm mb-3 line-clamp-2">
            {product.description}
          </p>
        )}
        <div className="flex justify-between items-center">
          <Badge variant="secondary" className="capitalize dark:bg-gray-700 dark:text-gray-200">
            {product.category}
          </Badge>
          <Button
            onClick={() => onAddToCart(product)}
            size="sm"
            className="flex items-center gap-1"
          >
            <Plus className="w-4 h-4" />
            Add
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

export default function OnlineMenuPage() {
  const {search} = useLocation();
  const linkedMerchantId = new URLSearchParams(search).get('merchant_id');
  const menuLoad = useRef(0);
  const [commerceTarget,setCommerceTarget] = useState(null);
  const [paypalTarget,setPaypalTarget] = useState(null);
  const [products, setProducts] = useState([]);
  const [cart, setCart] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [showCart, setShowCart] = useState(false);
  const [showCheckout, setShowCheckout] = useState(false);
  const [checkoutStep, setCheckoutStep] = useState('details');
  const [showAccount, setShowAccount] = useState(false);
  const [customerInfo, setCustomerInfo] = useState({
    name: "",
    email: "",
    phone: "",
    fulfillment_type: "pickup",
    delivery_address: "",
    special_instructions: "",
    requested_time: ""
  });
  const [loading, setLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState(null);
  const [pastOrders, setPastOrders] = useState([]);
  const [favoriteProducts, setFavoriteProducts] = useState([]);
  const [merchant, setMerchant] = useState(null);
  const catalogCurrency=merchantCurrency(merchant);
  const money=(value,showCode=false)=>formatMoney(value,catalogCurrency,{showCode});
  const [modifierGroups,setModifierGroups] = useState([]);
  const [menuError,setMenuError] = useState('');
  const {cardsAvailable,paypalAvailable,commerceAvailable,stripeAvailable,solanaPayAvailable} = useMerchantPayments(merchant?.id);
  const [selectedProductForModifiers, setSelectedProductForModifiers] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('');
  const paymentChoiceTouched = useRef(false);
  const [northSession,setNorthSession]=useState(null);
  const northCheckoutKey=useRef((crypto.randomUUID()+crypto.randomUUID()).replaceAll('-',''));
  const checkoutFingerprint = useRef(null);
  const [currentOrder, setCurrentOrder] = useState(null);
  const [showSolanaPayModal, setShowSolanaPayModal] = useState(false);
  const [selectedReward, setSelectedReward] = useState(null);

  const solanaReady = catalogCurrency==='USD' && solanaPayAvailable && !!(merchant?.settings?.solana_pay?.enabled && merchant?.settings?.solana_pay?.wallet_address);
  const cashAvailable = merchant?.settings?.online_ordering?.allow_cash_payment !== false;
  useEffect(() => {
    if (!paymentChoiceTouched.current && solanaReady) { setPaymentMethod('solana_pay'); return; }
    if ((paymentMethod === 'card' && cardsAvailable) || (paymentMethod === 'solana_pay' && solanaReady) || (paymentMethod === 'cash' && cashAvailable)) return;
    setPaymentMethod(solanaReady ? 'solana_pay' : cashAvailable ? 'cash' : cardsAvailable ? 'card' : '');
  }, [cardsAvailable, solanaReady, cashAvailable, paymentMethod]);

  const loadUserData = useCallback(async (user, menuProducts = [], generation = menuLoad.current) => {
    if (generation !== menuLoad.current) return;
    setFavoriteProducts(menuProducts.filter(product => user.favorite_product_ids?.includes(product.id)));
    // Customer accounts use their dedicated portal; generic order CRUD is
    // merchant-scoped and is never used to broaden public menu access.
    if (!user.demo_session && !['merchant_owner','merchant_admin','admin','super_admin','root_admin'].includes(user.role)) { setPastOrders([]); return; }
    try {
      const userOrders = await openTILL.entities.OnlineOrder.filter({ created_by: user.email }, "-created_date", 20);
      if (generation === menuLoad.current) setPastOrders(userOrders);
    } catch (error) {
      console.error("Error loading user data:", error);
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    const generation = ++menuLoad.current;
    try {
      setLoading(true);setMenuError('');setMerchant(null);setProducts([]);setModifierGroups([]);setCart([]);setPastOrders([]);setFavoriteProducts([]);
      setShowCheckout(false);setSelectedProductForModifiers(null);setCurrentOrder(null);setCommerceTarget(null);setPaypalTarget(null);setNorthSession(null);setShowSolanaPayModal(false);setSelectedReward(null);paymentChoiceTouched.current=false;setPaymentMethod('');
      northCheckoutKey.current=(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','');checkoutFingerprint.current=null;
      let userData=null;
      try { userData=await openTILL.auth.me(); } catch { /* Public customers do not need an account to view this menu. */ }
      if (generation !== menuLoad.current) return;
      setCurrentUser(userData);
      const targetMerchantId=linkedMerchantId || userData?.merchant_id;
      if (!targetMerchantId) throw new Error('Open the merchant’s online-ordering link to choose a menu. No merchant was specified.');
      const result=await openTILL.publicOnlineMenu(targetMerchantId);
      if (generation !== menuLoad.current) return;
      if (result?.success!==true || result.merchant?.id!==targetMerchantId || !Array.isArray(result.products)) throw new Error('This merchant’s online menu is unavailable.');
      if (userData?.demo_session===true && result.demo!==true) throw new Error('Exit the demo before placing orders with a live merchant.');
      setMerchant(result.merchant);setProducts(result.products);setModifierGroups(result.modifier_groups||[]);
      setCustomerInfo({name:userData?.full_name||'',email:userData?.email||'',phone:'',fulfillment_type:'pickup',delivery_address:'',special_instructions:'',requested_time:''});
      if (userData) void loadUserData(userData,result.products,generation);
    } catch (error) {
      if (generation === menuLoad.current) setMenuError(error.response?.data?.error || error.message || 'This merchant’s online menu could not be loaded.');
    } finally {
      if (generation === menuLoad.current) setLoading(false);
    }
  }, [loadUserData,linkedMerchantId]);

  useEffect(() => {
    loadInitialData();
    return () => { ++menuLoad.current; };
  }, [loadInitialData]);

  const handleToggleFavorite = useCallback(async (productId) => {
    if (!currentUser) {
      alert("Please log in to save favorites!");
      return;
    }

    const currentFavorites = currentUser.favorite_product_ids || [];
    let newFavorites;

    if (currentFavorites.includes(productId)) {
      newFavorites = currentFavorites.filter(id => id !== productId);
    } else {
      newFavorites = [...currentFavorites, productId];
    }

    try {
      await openTILL.auth.updateMe({ favorite_product_ids: newFavorites });
      const updatedUser = await openTILL.auth.me();
      setCurrentUser(updatedUser);
      loadUserData(updatedUser,products);
    } catch (error) {
      console.error("Error updating favorites", error);
    }
  }, [currentUser, loadUserData,products]);

  const chooseProduct = product => {
    if (product.pizza_config?.enabled === true || onlineProductGroups(product,modifierGroups).length) setSelectedProductForModifiers(product);
    else addToCart(product);
  };

  const addToCart = (product, modifiers = []) => {
    const existingItemIndex = cart.findIndex(
      item => item.id === product.id &&
      JSON.stringify(item.modifiers) === JSON.stringify(modifiers)
    );
    const modifierTotal = modifiers.reduce((sum, mod) => sum + (mod.price_adjustment || 0), 0);

    if (existingItemIndex > -1) {
      const newCart = [...cart];
      newCart[existingItemIndex].quantity += 1;
      newCart[existingItemIndex].item_total =
        (product.price + modifierTotal) *
        newCart[existingItemIndex].quantity;
      setCart(newCart);
    } else {
      setCart([...cart, {
        ...product,
        quantity: 1,
        modifiers,
        item_total: product.price + modifierTotal
      }]);
    }
    setSelectedProductForModifiers(null);
  };

  const updateCartQuantity = (index, quantity) => {
    if (quantity === 0) {
      setCart(cart.filter((_, i) => i !== index));
      return;
    }

    const newCart = [...cart];
    const item = newCart[index];
    const modifierTotal = item.modifiers?.reduce((sum, m) => sum + (m.price_adjustment || 0), 0) || 0;
    newCart[index].quantity = quantity;
    newCart[index].item_total = (item.price + modifierTotal) * quantity;
    setCart(newCart);
  };

  const calculateTotals = () => {
    const merchantTaxRate = Number(merchant?.settings?.tax_rate ?? 0.08);
    const lines = cart.map(item => ({cents:Math.round(Number(item.item_total) * 100), rate:item.tax_exempt === true ? 0 : Number(item.tax_rate ?? merchantTaxRate)}));
    const subtotalCents = lines.reduce((sum, item) => sum + item.cents, 0);
    const subtotal = subtotalCents / 100;
    const deliveryCents = customerInfo.fulfillment_type === "delivery" ? Math.round(Number(merchant?.settings?.online_ordering?.delivery_fee ?? 0) * 100) : 0;
    if (!Number.isFinite(merchantTaxRate) || merchantTaxRate < 0 || merchantTaxRate > 1 || lines.some(line => !Number.isSafeInteger(line.cents) || line.cents < 0 || !Number.isFinite(line.rate) || line.rate < 0 || line.rate > 1) || !Number.isSafeInteger(deliveryCents) || deliveryCents < 0) {
      return {subtotal:'0.00',rewardDiscount:'0.00',deliveryFee:'0.00',taxAmount:'0.00',total:'0.00',error:'This menu has an invalid price or tax setting. Contact the merchant before ordering.'};
    }
    
    // Apply reward discount
    let rewardDiscount = 0;
    if (currentUser?.demo_session === true && selectedReward) {
      if (selectedReward.reward_type === 'fixed_discount') {
        rewardDiscount = selectedReward.discount_value;
      } else if (selectedReward.reward_type === 'percentage_discount') {
        rewardDiscount = subtotal * (selectedReward.discount_value / 100);
        if (selectedReward.max_discount_amount > 0 && rewardDiscount > selectedReward.max_discount_amount) {
          rewardDiscount = selectedReward.max_discount_amount;
        }
      }
    }
    
    const discountCents = Math.min(subtotalCents, Math.max(0, Math.round(rewardDiscount * 100)));
    const discountedSubtotalCents = subtotalCents - discountCents;
    // Match the authoritative checkout: tax applies to the catalog subtotal,
    // while the configured delivery fee is added afterward.
    const taxCents = Math.round(lines.reduce((sum, line) => sum + line.cents * (subtotalCents ? discountedSubtotalCents / subtotalCents : 0) * line.rate, 0));
    const totalCents = discountedSubtotalCents + deliveryCents + taxCents;

    return {
      subtotal: subtotal.toFixed(2),
      rewardDiscount: (discountCents / 100).toFixed(2),
      deliveryFee: (deliveryCents / 100).toFixed(2),
      taxAmount: (taxCents / 100).toFixed(2),
      total: (totalCents / 100).toFixed(2)
    };
  };

  const resetOrderState = useCallback(() => {
    setCart([]);
    setCustomerInfo({
      name: currentUser?.full_name || "",
      email: currentUser?.email || "",
      phone: "",
      fulfillment_type: "pickup",
      delivery_address: "",
      special_instructions: "",
      requested_time: ""
    });
    setShowCheckout(false);
    setCheckoutStep('details');
    paymentChoiceTouched.current = false;
    setPaymentMethod('');
    setCurrentOrder(null);setCommerceTarget(null);setNorthSession(null);setPaypalTarget(null);northCheckoutKey.current=(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','');checkoutFingerprint.current=null;
    setShowSolanaPayModal(false);
    setSelectedReward(null);
  }, [currentUser]);

  const processCardCryptoPayment = async () => {
    if (currentUser?.demo_session !== true) return;
    // The isolated demo API already marks these orders simulated on creation.
    setCheckoutStep('confirmation');
    setTimeout(resetOrderState, 5000);
  };

  const initiateOrderProcess = async () => {
    if (!paymentMethod || (paymentMethod === 'card' && !cardsAvailable)) { alert('Choose an available payment method. Credit / debit cards are coming soon.'); return; }
    if (paymentMethod === 'solana_pay' && !solanaReady) { alert('This merchant has not configured Solana Pay yet.'); return; }
    if (cart.length === 0) {
      alert('Your cart is empty');
      return;
    }

    if (!customerInfo.name || !customerInfo.phone) {
      alert('Please enter your name and phone number');
      return;
    }
    if (customerInfo.fulfillment_type === 'delivery' && !customerInfo.delivery_address) {
      alert('Please enter a delivery address');
      return;
    }

    // Check minimum purchase for reward
    if (currentUser?.demo_session === true && selectedReward && selectedReward.min_purchase_amount > 0) {
      const subtotal = cart.reduce((sum, item) => sum + item.item_total, 0);
      if (subtotal < selectedReward.min_purchase_amount) {
        alert(`Minimum purchase of ${money(selectedReward.min_purchase_amount)} required for this reward`);
        return;
      }
    }

    setLoading(true);

    try {
      const totals = calculateTotals();
      if (totals.error) throw new Error(totals.error);
      const orderNumber = `ON-${Date.now()}`;

      const orderData = {
        merchant_id: merchant?.id || 'unknown',
        order_number: orderNumber,
        customer_name: customerInfo.name,
        customer_email: customerInfo.email || '',
        customer_phone: customerInfo.phone,
        items: cart.map(item => ({
          product_id: item.id,
          product_name: item.name,
          quantity: item.quantity,
          unit_price: item.price,
          modifiers: item.modifiers || [],
          item_total: item.item_total
        })),
        subtotal: parseFloat(totals.subtotal),
        tax_amount: parseFloat(totals.taxAmount),
        delivery_fee: parseFloat(totals.deliveryFee),
        discount_amount: parseFloat(totals.rewardDiscount),
        total: parseFloat(totals.total),
        fulfillment_type: customerInfo.fulfillment_type,
        delivery_address: customerInfo.fulfillment_type === 'delivery' ? customerInfo.delivery_address : null,
        special_instructions: customerInfo.special_instructions || null,
        requested_time: customerInfo.requested_time || null,
        status: "pending",
        payment_status: "unpaid",
        payment_method: paymentMethod==='card' && commerceAvailable ? 'moonpay_commerce' : paymentMethod==='card' && paypalAvailable ? 'paypal' : paymentMethod,
        payment_details: currentUser?.demo_session === true && selectedReward ? {
          reward_id: selectedReward.id,
          reward_name: selectedReward.name,
          points_used: selectedReward.points_required
        } : {}
      };

      const fingerprint = JSON.stringify({...orderData,order_number:undefined});
      if (checkoutFingerprint.current !== fingerprint) {
        northCheckoutKey.current=(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','');
        checkoutFingerprint.current=fingerprint;
      }

      if(currentUser?.demo_session!==true&&paymentMethod==='card'&&stripeAvailable){
        const data=await stripeMerchantRequest('online/prepare',{order_data:orderData,checkout_key:northCheckoutKey.current});
        setCurrentOrder(data.order);setCheckoutStep('payment');
        const checkout=await stripeMerchantRequest('checkout',{target_type:'online_order',order_id:data.order.id,checkout_key:northCheckoutKey.current});
        if(checkout.paid){setCheckoutStep('confirmation');setTimeout(resetOrderState,5000);}else openStripeURL(checkout.url);return;
      }
      if(currentUser?.demo_session!==true&&paymentMethod==='card'&&commerceAvailable){
        const {data}=await openTILL.functions.invoke('createMoonPayCommerceOnlineOrder',{order_data:orderData,checkout_key:northCheckoutKey.current});
        if(!data?.success||!data.order)throw new Error('Could not prepare merchant card checkout');
        setCurrentOrder(data.order);setCommerceTarget({target_type:'online_order',order_id:data.order.id,merchant_id:merchant.id,checkout_token:northCheckoutKey.current});setCheckoutStep('payment');return;
      }
      if(currentUser?.demo_session!==true&&paymentMethod==='card'&&paypalAvailable){
        const {data}=await openTILL.functions.invoke('createPayPalOnlineOrder',{order_data:orderData,checkout_key:northCheckoutKey.current});
        if(!data?.success||!data.order)throw new Error('Could not prepare card checkout');
        setCurrentOrder(data.order);setPaypalTarget({target_type:'online_order',order_id:data.order.id,merchant_id:merchant.id,checkout_token:northCheckoutKey.current});setCheckoutStep('payment');return;
      }
      if(currentUser?.demo_session!==true&&paymentMethod==='card'){
        const {data}=await openTILL.functions.invoke('createNorthOnlineOrder',{order_data:orderData,checkout_key:northCheckoutKey.current});
        setCurrentOrder(data.order);setNorthSession(data.north_session);setCheckoutStep('payment');return;
      }
      if(currentUser?.demo_session!==true&&paymentMethod==='solana_pay'){
        const {data}=await openTILL.functions.invoke('createSolanaOnlineOrder',{order_data:orderData,checkout_key:northCheckoutKey.current});
        if (!data?.success || !data.order) throw new Error('Unable to prepare Solana Pay order');
        setCurrentOrder(data.order);setShowSolanaPayModal(true);return;
      }
      if(currentUser?.demo_session!==true&&paymentMethod==='cash'){
        const {data}=await openTILL.functions.invoke('createCashOnlineOrder',{order_data:orderData,checkout_key:northCheckoutKey.current});
        if (!data?.success || !data.order) throw new Error('Unable to create your pay-on-collection order');
        setCurrentOrder(data.order);setCheckoutStep('confirmation');setTimeout(resetOrderState,5000);return;
      }
      if (currentUser?.demo_session === true) delete orderData.payment_status;
      const createdOrder = await openTILL.entities.OnlineOrder.create(orderData);
      setCurrentOrder(createdOrder);
      if (currentUser?.demo_session === true) {
        setCheckoutStep('confirmation');
        setTimeout(resetOrderState, 5000);
        return;
      }

      if (paymentMethod === 'cash') {
        // Cash is collected by staff at pickup/delivery; checkout does not mark it paid.
        setCheckoutStep('confirmation');
        setTimeout(resetOrderState, 5000);
      } else {
        setCheckoutStep('payment');
      }

    } catch (error) {
      console.error('Error initiating order process:', error);
      alert(error.response?.data?.error || error.message || 'Failed to initiate order. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleSolanaPaymentComplete = (success, details = {}) => {
    if (!success || !details.signature || details.payment_method !== 'solana_pay') return;
    // findSolanaPayTransaction has already verified and finalized the saved order.
    setShowSolanaPayModal(false);
    setCheckoutStep('confirmation');
    setTimeout(resetOrderState, 5000);
    if (currentUser) loadUserData(currentUser,products);
  };

  const filteredProducts = useMemo(() => (products || []).filter(product =>
    selectedCategory === "all" || product.category === selectedCategory
  ), [products, selectedCategory]);

  const categories = useMemo(() => ["all", ...new Set((products || []).map(p => p?.category).filter(Boolean))], [products]);
  const totals = calculateTotals();

  if (loading && products.length === 0) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-16 h-16 animate-spin text-blue-600 mx-auto mb-4" />
          <p className="text-gray-700 dark:text-gray-300">Loading menu...</p>
        </div>
      </div>
    );
  }
  if (menuError || !merchant) return <div className="flex min-h-[60vh] items-center justify-center bg-slate-50 p-6 text-slate-900"><div className="max-w-lg space-y-4 rounded-2xl border bg-white p-6"><h1 className="text-2xl font-bold">Online ordering</h1><p role="alert">{menuError || 'This merchant’s online menu is unavailable.'}</p><Button onClick={loadInitialData}>Try again</Button><p className="text-sm text-slate-500">Use the link supplied by the business you want to order from.</p></div></div>;

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      {currentUser?.demo_session === true && <div role="status" className="bg-purple-100 text-purple-900 p-3 text-center">
        Demo online ordering · Placing an order simulates payment and sends it to the POS online order queue
      </div>}
      {/* Header */}
      <header className="bg-white dark:bg-gray-800 shadow-sm sticky top-0 z-50 border-b dark:border-gray-700">
        <div className="max-w-7xl mx-auto px-4 py-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div>
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{merchant.display_name || merchant.business_name || 'Online Ordering'}</h1>
              <p className="text-gray-500 dark:text-gray-400">Order ahead for pickup or delivery</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {currentUser?.merchant_id === merchant.id && currentUser?.demo_session !== true && <Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(window.location.origin+'/OnlineMenu?merchant_id='+encodeURIComponent(merchant.id));alert('Public ordering link copied.');}catch{alert('Copy this ordering link: '+window.location.origin+'/OnlineMenu?merchant_id='+encodeURIComponent(merchant.id));}}}>Copy ordering link</Button>}
              {currentUser && (
                <Button variant="outline" onClick={() => setShowAccount(true)} className="dark:border-gray-600 dark:hover:bg-gray-700 dark:text-white">
                  My Account
                </Button>
              )}
              <Button
                onClick={() => setShowCart(true)}
                className="relative"
                disabled={cart.length === 0}
              >
                <ShoppingCart className="w-5 h-5 mr-2" />
                Cart ({cart.length})
                {cart.length > 0 && (
                  <Badge className="absolute -top-2 -right-2 bg-red-500 text-white">
                    {cart.reduce((sum, item) => sum + item.quantity, 0)}
                  </Badge>
                )}
              </Button>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 py-8">
        {/* Category Filter */}
        <div className="mb-8">
          <div className="flex gap-2 overflow-x-auto pb-2">
            {categories.map(category => (
              <Button
                key={category}
                variant={selectedCategory === category ? "default" : "outline"}
                onClick={() => setSelectedCategory(category)}
                className={`shrink-0 capitalize ${
                  selectedCategory === category 
                    ? 'dark:bg-blue-600 dark:text-white' 
                    : 'dark:border-gray-600 dark:hover:bg-gray-700 dark:text-white dark:bg-gray-800'
                }`}
              >
                {category === "all" ? "All Items" : category}
              </Button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{filteredProducts.map(product=><ProductCard key={product.id} product={product} currency={catalogCurrency} acceptsDUC={catalogCurrency==='USD' && merchantAcceptsDUC(merchant?.settings)} onAddToCart={chooseProduct} onToggleFavorite={handleToggleFavorite} isFavorite={currentUser?.favorite_product_ids?.includes(product.id)}/>)}</div>
        {!filteredProducts.length&&<p className="py-10 text-center text-slate-500">No items are available in this menu category.</p>}
      </div>

      {selectedProductForModifiers && (
        <OnlineMenuOptions
          key={selectedProductForModifiers.id}
          product={selectedProductForModifiers}
          currency={catalogCurrency}
          groups={modifierGroups}
          onAddToCart={addToCart}
          onCancel={() => setSelectedProductForModifiers(null)}
        />
      )}

      {/* Checkout Modal */}
      <Dialog open={showCheckout} onOpenChange={setShowCheckout}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto dark:bg-gray-800 dark:border-gray-700">
          <DialogHeader>
            <DialogTitle className="dark:text-white">
              {checkoutStep === 'details' && 'Order Details'}
              {checkoutStep === 'payment' && 'Complete Payment'}
              {checkoutStep === 'confirmation' && (paymentMethod === 'cash' ? 'Order received — pay on collection' : 'Order Confirmed!')}
            </DialogTitle>
            {checkoutStep === 'confirmation' && (
              <DialogDescription className="dark:text-gray-400">
                You will be redirected to the menu shortly.
              </DialogDescription>
            )}
          </DialogHeader>

          {checkoutStep === 'details' && (
            <div className="space-y-6">
              <Card className="dark:bg-gray-900 dark:border-gray-700">
                <CardHeader>
                  <CardTitle className="text-lg dark:text-white">Contact Information</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <Label className="dark:text-gray-200">Name *</Label>
                      <Input
                        value={customerInfo.name}
                        onChange={(e) => setCustomerInfo({...customerInfo, name: e.target.value})}
                        className="dark:bg-gray-700 dark:border-gray-600 dark:text-white"
                        required
                      />
                    </div>
                    <div>
                      <Label className="dark:text-gray-200">Phone *</Label>
                      <Input
                        type="tel"
                        value={customerInfo.phone}
                        onChange={(e) => setCustomerInfo({...customerInfo, phone: e.target.value})}
                        className="dark:bg-gray-700 dark:border-gray-600 dark:text-white"
                        required
                      />
                    </div>
                  </div>
                  <div>
                    <Label className="dark:text-gray-200">Email (optional)</Label>
                    <Input
                      type="email"
                      value={customerInfo.email}
                      onChange={(e) => setCustomerInfo({...customerInfo, email: e.target.value})}
                      className="dark:bg-gray-700 dark:border-gray-600 dark:text-white"
                    />
                  </div>
                </CardContent>
              </Card>

              {/* Loyalty Widget */}
              {currentUser?.demo_session === true && customerInfo.phone && merchant?.settings?.loyalty_program?.enabled && (
                <LoyaltyWidget
                  phone={customerInfo.phone}
                  merchant={merchant}
                  currency={catalogCurrency}
                  onRewardSelected={setSelectedReward}
                  selectedReward={selectedReward}
                />
              )}
              {currentUser?.demo_session !== true && merchant?.settings?.loyalty_program?.enabled && <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">Online reward redemption is not available yet. Ask the merchant to redeem rewards at the POS before paying; online checkout uses the listed catalog prices.</p>}

              <Card className="dark:bg-gray-900 dark:border-gray-700">
                <CardHeader>
                  <CardTitle className="text-lg dark:text-white">Order Fulfillment</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <button
                      type="button"
                      className={`p-4 border-2 rounded-lg text-center transition-colors ${
                        customerInfo.fulfillment_type === "pickup" 
                          ? "border-blue-500 bg-blue-50 dark:bg-blue-900/30 dark:border-blue-600" 
                          : "border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-800"
                      }`}
                      onClick={() => setCustomerInfo({...customerInfo, fulfillment_type: "pickup"})}
                    >
                      <Store className="w-8 h-8 mx-auto mb-2 dark:text-white" />
                      <div className="font-medium dark:text-white">Pickup</div>
                      <div className="text-sm text-gray-500 dark:text-gray-400">Free</div>
                    </button>
                    <button
                      type="button"
                      className={`p-4 border-2 rounded-lg text-center transition-colors ${
                        customerInfo.fulfillment_type === "delivery" 
                          ? "border-blue-500 bg-blue-50 dark:bg-blue-900/30 dark:border-blue-600" 
                          : "border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-800"
                      }`}
                      onClick={() => setCustomerInfo({...customerInfo, fulfillment_type: "delivery"})}
                    >
                      <Car className="w-8 h-8 mx-auto mb-2 dark:text-white" />
                      <div className="font-medium dark:text-white">Delivery</div>
                      <div className="text-sm text-gray-500 dark:text-gray-400">{money(merchant?.settings?.online_ordering?.delivery_fee ?? 0)}</div>
                    </button>
                    <button
                      type="button"
                      className={`p-4 border-2 rounded-lg text-center transition-colors ${
                        customerInfo.fulfillment_type === "dine_in" 
                          ? "border-blue-500 bg-blue-50 dark:bg-blue-900/30 dark:border-blue-600" 
                          : "border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-800"
                      }`}
                      onClick={() => setCustomerInfo({...customerInfo, fulfillment_type: "dine_in"})}
                    >
                      <UtensilsCrossed className="w-8 h-8 mx-auto mb-2 dark:text-white" />
                      <div className="font-medium dark:text-white">Dine In</div>
                      <div className="text-sm text-gray-500 dark:text-gray-400">Free</div>
                    </button>
                  </div>

                  {customerInfo.fulfillment_type === "delivery" && (
                    <div>
                      <Label className="dark:text-gray-200">Delivery Address *</Label>
                      <Textarea
                        value={customerInfo.delivery_address}
                        onChange={(e) => setCustomerInfo({...customerInfo, delivery_address: e.target.value})}
                        placeholder="Enter your complete delivery address"
                        className="dark:bg-gray-700 dark:border-gray-600 dark:text-white"
                        required
                      />
                    </div>
                  )}

                  <div>
                    <Label className="dark:text-gray-200">Special Instructions (optional)</Label>
                    <Textarea
                      value={customerInfo.special_instructions}
                      onChange={(e) => setCustomerInfo({...customerInfo, special_instructions: e.target.value})}
                      placeholder="Any special requests or dietary restrictions"
                      className="dark:bg-gray-700 dark:border-gray-600 dark:text-white"
                    />
                  </div>
                </CardContent>
              </Card>
              
              <Card className="dark:bg-gray-900 dark:border-gray-700">
                <CardHeader>
                  <CardTitle className="text-lg dark:text-white">Payment Method</CardTitle>
                </CardHeader>
                <CardContent>
                  <select
                    value={paymentMethod}
                    onChange={(e) => { paymentChoiceTouched.current = true; setPaymentMethod(e.target.value); }}
                    className="w-full border-2 rounded-lg p-3 dark:bg-gray-700 dark:border-gray-600 dark:text-white"
                  >
                    <option value="" disabled>Choose a payment method</option>
                      <option value="card" disabled={!cardsAvailable}>{commerceAvailable ? "Credit/Debit Card — USDC settlement" : paypalAvailable ? "Credit/Debit Card — PayPal" : cardsAvailable ? "Credit/Debit Card" : "Credit/Debit Card — Coming soon"}</option>
                    {merchant?.settings?.online_ordering?.allow_cash_payment !== false && (
                      <option value="cash">Cash on {customerInfo.fulfillment_type === 'delivery' ? 'Delivery' : 'Pickup'}</option>
                    )}
                    {solanaReady && (
                      <option value="solana_pay">Solana Pay (Crypto)</option>
                    )}
                  </select>
                </CardContent>
              </Card>

              <Card className="dark:bg-gray-900 dark:border-gray-700">
                <CardHeader>
                  <CardTitle className="text-lg dark:text-white">Order Summary</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2 text-sm dark:text-gray-200">
                    {totals.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{totals.error}</p>}
                    <div className="flex justify-between">
                      <span>Subtotal:</span>
                      <span>{money(totals.subtotal)}</span>
                    </div>
                    {parseFloat(totals.rewardDiscount) > 0 && (
                      <div className="flex justify-between text-green-600 dark:text-green-400">
                        <span>Reward Discount:</span>
                        <span>{money(-Number(totals.rewardDiscount))}</span>
                      </div>
                    )}
                    {parseFloat(totals.deliveryFee) > 0 && (
                      <div className="flex justify-between">
                        <span>Delivery Fee:</span>
                        <span>{money(totals.deliveryFee)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span>Tax:</span>
                      <span>{money(totals.taxAmount)}</span>
                    </div>
                    <Separator className="dark:bg-gray-600" />
                    <div className="flex justify-between text-lg font-bold dark:text-white">
                      <span>Total:</span>
                      <span>{money(totals.total,true)}</span>
                    </div>
                    {catalogCurrency==='USD' && merchantAcceptsDUC(merchant?.settings)&&<div className="rounded-lg border border-cyan-200 bg-cyan-50 p-3 text-cyan-950"><p className="text-sm font-semibold">Solana Pay estimate</p><DUCPrice usd={totals.total}/><p className="mt-1 text-xs">The final DUC amount and fees are confirmed at checkout.</p></div>}
                  </div>
                </CardContent>
              </Card>

              <div className="flex gap-3">
                <Button variant="outline" onClick={() => setShowCheckout(false)} className="flex-1 dark:border-gray-600 dark:hover:bg-gray-700 dark:text-white">
                  Back to Menu
                </Button>
                <Button
                  onClick={initiateOrderProcess}
                  className="flex-1"
                  disabled={
                    !customerInfo.name ||
                    !customerInfo.phone ||
                    (customerInfo.fulfillment_type === "delivery" && !customerInfo.delivery_address) ||
                    !!totals.error ||
                    loading
                  }
                >
                  {loading ? "Processing..." : "Place Order"}
                </Button>
              </div>
            </div>
          )}

          {checkoutStep === 'payment' && (
            <div className="space-y-4">
              {currentUser?.demo_session===true?<><p>Demo payment only</p><Button onClick={()=>processCardCryptoPayment({method:paymentMethod})}>Simulate payment</Button></>:commerceTarget?<MoonPayCommerceCheckout inline target={commerceTarget} onClose={()=>{setCommerceTarget(null);setCheckoutStep('details');}} onPaid={()=>{setCommerceTarget(null);setCheckoutStep('confirmation');setTimeout(resetOrderState,5000);}}/>:paypalTarget?<PayPalCheckout inline target={paypalTarget} onClose={()=>{setPaypalTarget(null);setCheckoutStep('details');}} onPaid={()=>{setPaypalTarget(null);setCheckoutStep('confirmation');setTimeout(resetOrderState,5000);}}/>:northSession?<NorthCheckout inline session={northSession} onClose={()=>setNorthSession(null)} confirm={async id=>{const {data}=await openTILL.functions.invoke('confirmNorthOnlinePayment',{access_token:northCheckoutKey.current,session_id:id});return data;}} onPaid={()=>{setNorthSession(null);setCheckoutStep('confirmation');}}/>:<p>Payment status must be verified with the selected provider. Reopen the original checkout or contact the merchant before paying again.</p>}
              <Button variant="link" onClick={() => setCheckoutStep('details')} className="w-full dark:text-blue-400">
                Back to Details
              </Button>
            </div>
          )}

          {checkoutStep === 'confirmation' && (
            <div className="text-center py-10">
              <CheckCircle className="w-16 h-16 mx-auto text-green-500 mb-4" />
              <h3 className="text-xl font-semibold dark:text-white">Thank you for your order!</h3>
              <p className="text-gray-500 dark:text-gray-400 mt-2">Your order has been placed successfully.</p>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {showSolanaPayModal && currentOrder && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-gray-800 rounded-xl max-w-md w-full p-6">
            <SolanaPayScreen
              key={currentOrder.id}
              order={currentOrder}
              settings={merchant?.settings}
              targetType="online_order"
              checkoutToken={northCheckoutKey.current}
              onPaymentComplete={handleSolanaPaymentComplete}
            />
            <Button
              variant="outline"
              className="w-full mt-4 dark:border-gray-600 dark:hover:bg-gray-700 dark:text-white"
              onClick={() => {
                setShowSolanaPayModal(false);
                setCurrentOrder(null);
                setCheckoutStep('details');
              }}
            >
              Cancel Payment
            </Button>
          </div>
        </div>
      )}

      {currentUser && (
        <Dialog open={showAccount} onOpenChange={setShowAccount}>
          <DialogContent className="sm:max-w-3xl max-h-[90vh] overflow-y-auto dark:bg-gray-800 dark:border-gray-700">
            <DialogHeader>
              <DialogTitle className="dark:text-white">My Account</DialogTitle>
              <DialogDescription className="dark:text-gray-400">
                View your order history, favorites, and profile information.
              </DialogDescription>
            </DialogHeader>
            <div className="py-4">
              <div className="flex items-center gap-4 border-b pb-4 mb-4 dark:border-gray-700">
                <div className="w-16 h-16 bg-blue-100 dark:bg-blue-900 rounded-full flex items-center justify-center text-blue-600 dark:text-blue-300 text-2xl font-bold">
                  {currentUser.full_name ? currentUser.full_name.charAt(0).toUpperCase() : 'U'}
                </div>
                <div>
                  <h3 className="text-xl font-semibold dark:text-white">{currentUser.full_name}</h3>
                  <p className="text-gray-600 dark:text-gray-400">{currentUser.email}</p>
                </div>
              </div>

              <Tabs defaultValue="history">
                <TabsList className="grid w-full grid-cols-2 dark:bg-gray-700">
                  <TabsTrigger value="history" className="dark:data-[state=active]:bg-blue-600 dark:data-[state=active]:text-white dark:data-[state=inactive]:text-gray-300">
                    Order History
                  </TabsTrigger>
                  <TabsTrigger value="favorites" className="dark:data-[state=active]:bg-blue-600 dark:data-[state=active]:text-white dark:data-[state=inactive]:text-gray-300">
                    My Favorites
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="history" className="mt-4">
                  <div className="space-y-4">
                    {pastOrders.length > 0 ? (
                      pastOrders.map(order => (
                        <Card key={order.id} className="dark:bg-gray-900 dark:border-gray-700">
                          <CardContent className="p-4 flex justify-between items-center">
                            <div>
                              <p className="font-semibold dark:text-white">Order {order.order_number}</p>
                              <p className="text-sm text-gray-600 dark:text-gray-400">{new Date(order.created_date).toLocaleString()}</p>
                            </div>
                            <div className="text-right">
                              <p className="font-bold dark:text-white">{formatMoney(order.total,orderCurrency(order),{showCode:true})}</p>
                              <Badge variant="secondary" className="capitalize mt-1 dark:bg-gray-700 dark:text-gray-200">{order.status}</Badge>
                            </div>
                          </CardContent>
                        </Card>
                      ))
                    ) : (
                      <p className="text-center text-gray-500 dark:text-gray-400 py-8">No past orders found.</p>
                    )}
                  </div>
                </TabsContent>
                <TabsContent value="favorites" className="mt-4">
                  {favoriteProducts.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {favoriteProducts.map(product => (
                        <ProductCard
                          currency={catalogCurrency} acceptsDUC={catalogCurrency==='USD' && merchantAcceptsDUC(merchant?.settings)}
                          key={product.id}
                          product={product}
                          onAddToCart={chooseProduct}
                          onToggleFavorite={handleToggleFavorite}
                          isFavorite={true}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-center text-gray-500 dark:text-gray-400 py-8">You haven't favorited any items yet.</p>
                  )}
                </TabsContent>
              </Tabs>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowAccount(false)} className="dark:border-gray-600 dark:hover:bg-gray-700 dark:text-white">
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
import {stripeMerchantRequest,openStripeURL} from '@/lib/stripeMerchantClient';
