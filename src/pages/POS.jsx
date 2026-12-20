import {useMerchantFeatures} from '@/components/motherboard/useMerchantFeatures';
import useMerchantPayments from '@/hooks/useMerchantPayments';
import SolanaPayScreen from '@/components/customer-display/SolanaPayScreen';
import StripeTerminalPayment from '@/components/payment/StripeTerminalPayment';
import PayPalCounterPayment from '@/components/payment/PayPalCounterPayment';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import PizzaBuilder from '@/components/pizzeria/PizzaBuilder';
import PizzaSetup from '@/components/pizzeria/PizzaSetup';
import ForecourtPanel from '@/components/forecourt/ForecourtPanel';
import { useState, useEffect, useRef, useMemo } from "react";
import { posopenTILL as openTILL } from "@/lib/posClient";
import { Button } from "@/components/ui/button";
import { AlertCircle } from "lucide-react";
import { createPageUrl } from "@/utils";
import { initPOSSession } from "@/lib/posInit";
import OwnerStationSetup from '@/components/pos/OwnerStationSetup';
import { useActiveStaff } from "@/hooks/useActiveStaff";
import { useActiveLocation } from "@/hooks/useActiveLocation";
import { OnlineOrdersView, OpenTicketsView } from "../components/pos/POSOrderViews";
import { logStaffAction } from "@/lib/posAudit";
import POSToolbar from "../components/pos/POSToolbar";
import POSTables, {useTableView} from "../components/pos/POSTables";
import POSMainLayout from "../components/pos/POSMainLayout";
import {merchantCurrency} from '../../shared/currency.js';
import POSDialogs from "../components/pos/POSDialogs";
import WeightEntryDialog from "../components/pos/WeightEntryDialog";
import { weightedProduct, posCheckoutQuantity, posOrderWeightFields, restoreWeighedCartLine } from '@/lib/serialScale';

// POS_MODES are defined but the UI selector for them is removed based on the outline.
// The default posMode is 'restaurant' and will be used throughout the application.
const POS_MODES = [
  { value: "restaurant", label: "Restaurant", color: "bg-blue-500" },
  { value: "retail", label: "Retail", color: "bg-green-500" },
  { value: "quick_service", label: "Quick Service", color: "bg-yellow-500" },
  { value: "food_truck", label: "Food Truck", color: "bg-purple-500" }
];

export default function POSPage() {
  const {hasFeature:hasChipFeature}=useMerchantFeatures();
  const [solanaPayOrder, setSolanaPayOrder] = useState(null);
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [cart, setCart] = useState([]);
  const [pizzaProduct,setPizzaProduct]=useState(null);
  const [weightProduct, setWeightProduct] = useState(null);
  const [industryTool,setIndustryTool]=useState(null);
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  // posMode is now fixed to "restaurant" as the selector is removed.
  // If dynamic mode switching is needed in the future, a different UI mechanism would be required.
  const [posMode, setPosMode] = useState("restaurant");
  const [searchTerm, setSearchTerm] = useState("");
  const [departments, setDepartments] = useState([]);
  const [selectedDepartment, setSelectedDepartment] = useState("all");
  const [showPayment, setShowPayment] = useState(false);
  const [discountPercent, setDiscountPercent] = useState(0);
  const [tableNumber, setTableNumber] = useState("");
  const [settings, setSettings] = useState(null);
  const {cardsAvailable, cardProvider, ebtAvailable, solanaPayAvailable, paypalCounterAvailable} = useMerchantPayments(settings?.merchant_id, {inPerson:true});
  const [stripePaymentOpen,setStripePaymentOpen]=useState(false);
  const [stripeOrderData,setStripeOrderData]=useState(null);
  const [stripeOrderScope,setStripeOrderScope]=useState(null);
  const [stripePending,setStripePending]=useState(false);
  const [paypalPaymentOpen,setPayPalPaymentOpen]=useState(false);
  const [paypalOrderData,setPayPalOrderData]=useState(null);
  const [paypalOrderScope,setPayPalOrderScope]=useState(null);
  const paymentScopeRef=useRef(null);
  const [paypalPending,setPayPalPending]=useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);
  const [scannerActive, setScannerActive] = useState(false);
  const [productNotFoundDialog, setProductNotFoundDialog] = useState({
    isOpen: false,
    barcode: ''
  });
  const [currentOrderId, setCurrentOrderId] = useState(null);
  const [order, setOrder] = useState(null);
  const [stationId, setStationId] = useState(null);
  paymentScopeRef.current=`${settings?.merchant_id}:${stationId}`;
  const orderContextRef=useRef(null);orderContextRef.current={id:currentOrderId,scope:paymentScopeRef.current};
  const posMountedRef=useRef(true);
  useEffect(()=>{posMountedRef.current=true;return()=>{posMountedRef.current=false;};},[]);
  const [stationName, setStationName] = useState('');
  const [viewMode, setViewMode] = useState('pos');
  const tableView=useTableView();
  const [openTickets, setOpenTickets] = useState([]);
  const [pendingOnlineOrders, setPendingOnlineOrders] = useState([]);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [stationSetup, setStationSetup] = useState(null);
  const [posProductView, setPosProductView] = useState('departments');
  const [isOpenItemDialogOpen, setIsOpenItemDialogOpen] = useState(false);
  const [isAgeVerificationOpen, setIsAgeVerificationOpen] = useState(false);
  const [ageVerificationData, setAgeVerificationData] = useState(null);
  const [deviceSessionId, setDeviceSessionId] = useState(null);
  const [initError, setInitError] = useState(null); // New state for initialization errors
  const [showPaymentChoice, setShowPaymentChoice] = useState(false);
  const [waitingForCustomer, setWaitingForCustomer] = useState(false);
  const [customerSelectedMethod, setCustomerSelectedMethod] = useState(null);

  // Refs to track if we're currently loading to prevent duplicate calls
  const loadingProductsRef = useRef(false);
  const loadingCustomersRef = useRef(false);
  const loadingOrdersRef = useRef(false);
  const loadingTicketsRef = useRef(false);
  const barcodeHandlerRef = useRef(null);

  const isKitchenDisplayEnabled = settings?.merchant_id === 'demo' || settings?.demo_session === true
    ? settings?.kitchen_display?.enabled !== false
    : settings?.kitchen_display?.enabled === true && hasChipFeature('kitchen_display');

  // Active staff / cashier operating this terminal. The station session
  // (merchant login) persists; locking only clears the active cashier and
  // shows the PIN lock screen for a fast staff switch — no full logout.
  const isDemo = settings?.merchant_id === 'demo';
  const demoChannelId = useRef(crypto.randomUUID());
  const demoSnapshot = useRef({type:'cart',items:[],total:0});
  useEffect(() => {
    if(settings?.merchant_id !== 'demo') return;
    const channel = new BroadcastChannel('opentill-demo-display-'+demoChannelId.current);
    channel.onmessage = event => { if(event.data?.type==='hello') channel.postMessage(demoSnapshot.current); };
    const timer=setInterval(()=>channel.postMessage(demoSnapshot.current),2000);
    return()=>{clearInterval(timer);channel.close();};
  },[settings?.merchant_id]);
  useEffect(()=>{
    if(settings?.merchant_id !== 'demo') return;
    const totals=calculateTotals();
    demoSnapshot.current={type:'cart',items:cart.map(item=>({name:item.name,quantity:item.quantity,total:Number(item.itemTotal ?? item.price ?? 0)*Number(item.quantity||0)})),total:Number(totals.cardTotal||0)};
    const channel=new BroadcastChannel('opentill-demo-display-'+demoChannelId.current);
    channel.postMessage(demoSnapshot.current);channel.close();
  },[cart,discountPercent,settings]);

  const isDemoSession = settings?.demo_session === true;
  const { activeStaff, staffProof, isLocked, lock, setStaff } = useActiveStaff(stationId, settings?.merchant_id);
  const [isMerchantPreview, setIsMerchantPreview] = useState(null);
  const tablesOpen=tableView.open && viewMode==='pos' && (isDemo||isDemoSession||isMerchantPreview||(!isLocked&&!!staffProof));
  useEffect(()=>{tableView.setOpen(false);},[viewMode,stationId,settings?.merchant_id,activeStaff?.id,isLocked,isMerchantPreview]);

  useEffect(() => {
    let active = true;
    openTILL.auth.me()
      .then(user => {
        if (active) setIsMerchantPreview(user?.is_impersonating === true);
      })
      .catch(() => {
        if (active) setIsMerchantPreview(null);
      });
    return () => { active = false; };
  }, []);
  const { locations, activeLocationId, activeLocation, switchLocation, isMultiLocation } = useActiveLocation(settings?.merchant_id);

  // Guards sensitive POS actions behind an active cashier. When the terminal
  // is locked, switches back to the POS view so the lock screen is visible.
  const requireStaff = () => {
    if (isDemo || (isDemoSession && isMerchantPreview)) return true;
    if (!activeStaff) {
      lock();
      setViewMode('pos');
      return false;
    }
    return true;
  };

  const logAction = (actionType, description, metadata = {}, severity = 'info') => {
    if (isDemo) return;
    return logStaffAction({
      merchantId: settings?.merchant_id, stationId, stationName,
      staff: activeStaff, actionType, description, metadata, severity,
    });
  };

  useEffect(() => { setWeightProduct(null); }, [settings?.merchant_id, stationId, activeStaff?.id]);

  // Handle window resize
  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };

    handleResize();
    window.addEventListener("resize", handleResize);

    return () => {
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  // Handle return from Stripe-hosted wallet (Apple Pay / Google Pay) checkout.
  // On success the URL carries wallet_paid=1&session_id=...; on cancel,
  // wallet_canceled=1. We confirm the paid order server-side, notify the cashier,
  // then strip the query params so a refresh doesn't reprocess.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('session_id');
    const paid = params.get('wallet_paid') === '1';
    const canceled = params.get('wallet_canceled') === '1';
    if (!sessionId && !canceled) return;

    const cleanUrl = () => {
      const url = new URL(window.location.href);
      url.searchParams.delete('wallet_paid');
      url.searchParams.delete('wallet_canceled');
      url.searchParams.delete('session_id');
      window.history.replaceState({}, '', url.toString());
    };

    if (canceled && !paid) {
      cleanUrl();
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        let merchantId = settings?.merchant_id;
        if (!merchantId) {
          try {
            const pin = JSON.parse(localStorage.getItem('pinLoggedInUser') || 'null');
            merchantId = pin?.merchant_id;
          } catch { /* ignore */ }
        }
        if (!merchantId) {
          try { merchantId = (await openTILL.auth.me())?.merchant_id; } catch { /* ignore */ }
        }
        if (!merchantId || !sessionId) { cleanUrl(); return; }

        const { data } = await openTILL.functions.invoke('confirmWalletCheckout', { sessionId, merchantId });
        if (cancelled) return;
        if (data?.success) {
          alert(`Payment successful!\nOrder completed via Apple Pay / Google Pay.`);
        } else {
          alert(data?.error || 'Wallet payment could not be confirmed.');
        }
      } catch (e) {
        if (!cancelled) {
          console.error('Wallet confirm error:', e);
          alert('Wallet payment could not be confirmed.');
        }
      } finally {
        if (!cancelled) cleanUrl();
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Load initial data - ONLY ONCE on mount
  useEffect(() => {
    const initializePOS = async () => {
      setIsLoadingData(true);
      setInitError(null); // Clear previous errors

      try {
        console.log('POS: Starting initialization...');

        // **THE FIX**: Ensure settings are loaded BEFORE anything else.
        const session = await initPOSSession({ setSettings, setStationId, setStationName, setInitError });
        if (session?.stationSetup) {
          setStationSetup(session);
          return;
        }

        // Now that settings (including merchant_id) are guaranteed to be loaded,
        // load the rest of the data.
        await Promise.all([
          loadProducts(),
          loadCustomers(),
          loadDepartments(),
        ]);
        console.log('POS: All data loaded successfully');
      } catch (error) {
        console.error('POS: Fatal error during initialization:', error);
        setInitError(error.message || 'Failed to initialize POS');
      } finally {
        setIsLoadingData(false);
      }
    };
    initializePOS();
  }, []); // Empty dependency array - only run once

  // Load pending online orders - ONLY when merchant_id is available and in online orders view
  useEffect(() => {
    if (settings?.merchant_id === 'demo') {
      console.log('Demo Mode: Skipping online orders load.');
      return;
    }
    if (settings?.merchant_id && viewMode === 'online_orders') {
      loadPendingOnlineOrders();
      // Poll every 60 seconds (increased from 30)
      const interval = setInterval(loadPendingOnlineOrders, 60000);
      return () => clearInterval(interval);
    }
  }, [settings?.merchant_id, viewMode]); // Updated dependency array

  // Load open tickets - ONLY when in that view
  useEffect(() => {
    if (settings?.merchant_id === 'demo') {
      console.log('Demo Mode: Skipping open tickets load.');
      return;
    }
    if (viewMode === 'open_tickets' && settings?.merchant_id && isKitchenDisplayEnabled) {
      loadOpenTickets();
      // Poll every 30 seconds (increased from 10)
      const interval = setInterval(loadOpenTickets, 30000);
      return () => clearInterval(interval);
    }
  }, [viewMode, settings?.merchant_id, isKitchenDisplayEnabled]); // Updated dependency array

  // Update preview order - debounced
  useEffect(() => {
    if (settings?.merchant_id === 'demo') {
      console.log('Demo Mode: Skipping updatePreviewOrder.');
      return;
    }
    if (cart.length === 0 || !stationId || !settings?.merchant_id || viewMode !== 'pos') {
      return;
    }

    // Debounce preview updates to avoid rate limiting
    const timeoutId = setTimeout(() => {
      updatePreviewOrder();
    }, 500);

    return () => clearTimeout(timeoutId);
  }, [cart, discountPercent, selectedCustomer, tableNumber, stationId, stationName, posMode, settings, viewMode]);

  // Poll for order status updates when an order is active
  useEffect(() => {
    if (settings?.merchant_id === 'demo') {
      console.log('Demo Mode: Skipping order status polling.');
      return;
    }
    let interval,active=true;
    const requestScope=`${settings?.merchant_id}:${stationId}`;
    if (currentOrderId && settings?.merchant_id && viewMode === 'pos') {
      const fetchOrder = async () => {
        try {
          const fetchedOrder = await openTILL.entities.Order.get(currentOrderId);
          if(!active||orderContextRef.current?.id!==currentOrderId||orderContextRef.current?.scope!==requestScope)return;
          
          // Only update state if the order data has actually changed
          if (JSON.stringify(fetchedOrder) !== JSON.stringify(order)) {
            console.log('POS: Order status changed:', {
              id: fetchedOrder.id,
              status: fetchedOrder.status,
              payment_method: fetchedOrder.payment_method
            });
            
            setOrder(fetchedOrder);
            
            // Track when customer selects payment method
            if (waitingForCustomer && fetchedOrder.payment_method && fetchedOrder.payment_method !== 'pending') {
              console.log('POS: Customer selected payment method:', fetchedOrder.payment_method);
              setCustomerSelectedMethod(fetchedOrder.payment_method);
            }
            
            // Auto-close dialog and open payment modal when customer completes tip/approval and selects payment
            if (!isDemoSession && waitingForCustomer && fetchedOrder.status === 'payment_in_progress' && !['card','solana_pay'].includes(fetchedOrder.payment_method)) {
              console.log('POS: Customer ready for card payment, opening payment modal');
              setShowPaymentChoice(false);
              setWaitingForCustomer(false);
              setShowPayment(true);
            }
            
            // Handle Solana Pay completion
            if (fetchedOrder.status === 'completed' && fetchedOrder.payment_method === 'solana_pay') {
              console.log('POS: Solana payment completed, clearing order...');
              
              alert(`Payment successful!\nOrder ${fetchedOrder.order_number} completed via Solana Pay\n\nTransaction: ${fetchedOrder.payment_details?.signature || 'N/A'}\nAmount: ${fetchedOrder.payment_details?.amount || 0} ${fetchedOrder.payment_details?.token || 'TOKEN'}`);
              
              setCart([]);
              setSelectedCustomer(null);
              setDiscountPercent(0);
              setTableNumber("");
              setShowPayment(false);
              setSolanaPayOrder(null);
              walletCheckoutAttempt.current={fingerprint:null,key:null};
              setShowPaymentChoice(false);
              setWaitingForCustomer(false);
              setCurrentOrderId(null);
              setOrder(null);
              setCustomerSelectedMethod(null);
              setPosProductView('departments');
              setSelectedDepartment('all');
              
              if (viewMode === 'open_tickets') {
                loadOpenTickets();
              }
            }
            
            // Handle any completed order
            if (!['paypal','stripe'].includes(fetchedOrder.payment_provider)&&((fetchedOrder.status === 'completed' && order?.status !== 'completed') ||
                (isDemoSession && fetchedOrder.payment_status === 'simulated' && order?.payment_status !== 'simulated'))) {
              if(fetchedOrder.payment_status==='simulated'||fetchedOrder.payment_status==='paid')setLastReceipt(fetchedOrder.id);
              console.log('POS: Order completed, cleaning up...');
              
              setTimeout(() => {
                if (posMountedRef.current&&orderContextRef.current?.id===fetchedOrder.id&&orderContextRef.current?.scope===requestScope) {
                  console.log('POS: Clearing completed order from POS');
                  setCurrentOrderId(null);
                  setOrder(null);
                  setCart([]);
                  setShowPayment(false);
                  setShowPaymentChoice(false);
                  setWaitingForCustomer(false);
                }
              }, 3000);
            }
          }
        } catch (error) {
          if(!active||orderContextRef.current?.id!==currentOrderId||orderContextRef.current?.scope!==requestScope)return;
          // Silently handle "not found" errors - this is expected when order is deleted
          if (error.message && (error.message.includes('not found') || error.message.includes('Object not found'))) {
            console.log('POS: Order no longer exists, clearing state');
            setOrder(null);
            setCurrentOrderId(null);
          } else {
            // Only log unexpected errors
            console.error("POS: Unexpected polling error:", error.message);
          }
        }
      };

      fetchOrder();
      interval = setInterval(fetchOrder, 2000);
    } else {
      if (order !== null) {
        setOrder(null);
      }
    }

    return () => {
      active=false;
      if (interval) {
        clearInterval(interval);
      }
    };
  }, [currentOrderId, settings?.merchant_id, viewMode, order?.status, order?.payment_method, waitingForCustomer]);


  // Clear preview when cart is empty
  useEffect(() => {
    if (settings?.merchant_id === 'demo') {
      console.log('Demo Mode: Skipping preview clear based on empty cart.');
      return;
    }
    if (cart.length === 0 && currentOrderId && stationId && settings?.merchant_id) {
      const timeoutId = setTimeout(() => {
        clearPreview();
      }, 1000);
      return () => clearTimeout(timeoutId);
    }
  }, [cart.length, currentOrderId, stationId, settings?.merchant_id]);

  // Device Session Registration and Heartbeat
  useEffect(() => {
    // Wait for trusted session identity; failed checks must not register a terminal.
    if (isMerchantPreview === null) return;

    // Super Admin merchant previews are not physical POS terminals.
    // Do not create device sessions or run device heartbeats.
    if (isMerchantPreview) {
      console.log('POS: Merchant preview - skipping device session and heartbeat');
      setDeviceSessionId(null);
      return;
    }

    if (settings?.merchant_id === 'demo') {
      console.log('Demo Mode: Skipping device session registration and heartbeat.');
      return;
    }
    if (!stationId || !settings?.merchant_id) {
      console.log('POS: Missing stationId or merchant_id, skipping device session');
      return;
    }

    let sessionId = null;

    const registerSession = async () => {
      try {
        console.log('POS: Registering device session...', {
          merchant_id: settings.merchant_id,
          station_id: stationId,
          station_name: stationName
        });

        const { data } = await openTILL.functions.invoke('registerDeviceSession', {
          merchant_id: settings.merchant_id, // Pass merchant_id explicitly
          device_name: stationName || 'POS Terminal',
          device_type: 'pos',
          station_id: stationId,
          station_name: stationName,
          metadata: {
            pos_mode: posMode,
            browser: navigator.userAgent,
            screen_resolution: `${window.screen.width}x${window.screen.height}`
          }
        });

        if (data?.session?.session_id) {
          sessionId = data.session.session_id;
          setDeviceSessionId(sessionId);
          console.log('POS: Device session registered successfully:', sessionId);
        } else {
          console.warn('POS: Session registration returned no session_id');
        }
      } catch (error) {
        console.error('POS: Error registering device session:', error);
        // Don't break the app, just log
      }
    };

    const sendHeartbeat = async () => {
      if (!sessionId) {
        console.log('POS: No session ID, skipping heartbeat');
        return;
      }

      try {
        const { data } = await openTILL.functions.invoke('updateDeviceHeartbeat', {
          session_id: sessionId,
          active_order_id: currentOrderId || null,
          active_order_number: order?.order_number || null,
          status: cart.length > 0 ? 'online' : 'idle'
        });

        // Check if session was force-disconnected
        if (data?.forced_disconnect) {
          console.log('POS: Session was force-disconnected by admin');
          // Optionally show message or redirect
        }
      } catch (error) {
        // Only log error occasionally to avoid spam
        if (Math.random() < 0.1) {
          console.log('POS: Heartbeat error (suppressed):', error.message);
        }
        // Don't break the app - heartbeat failures are not critical
      }
    };

    // Register session immediately
    registerSession();

    // Send heartbeat every 30 seconds
    const heartbeatInterval = setInterval(sendHeartbeat, 30000);

    // Cleanup on unmount
    return () => {
      clearInterval(heartbeatInterval);

      if (sessionId) {
        openTILL.functions.invoke('disconnectDeviceSession', {
          session_id: sessionId
        }).catch(err => {
          // Ignore disconnect errors on cleanup
          console.log('POS: Session disconnect on cleanup (ignored)');
        });
      }
    };
  }, [stationId, stationName, settings?.merchant_id, posMode, currentOrderId, order?.order_number, cart.length, isMerchantPreview]);

  // Add keyboard barcode scanner listener
  useEffect(() => {
    if(tablesOpen)return;
    console.log('POS: Barcode scanner setup check:', {
      hasSettings: !!settings,
      enabled: settings?.hardware?.barcodeScanner?.enabled,
      type: settings?.hardware?.barcodeScanner?.type
    });

    // ALWAYS enable keyboard scanner for demo/development
    const scannerEnabled = true; // Force enable for now
    const scannerType = settings?.hardware?.barcodeScanner?.type || 'keyboard';

    if (!scannerEnabled || scannerType !== 'keyboard') {
      console.log('POS: Keyboard barcode scanner disabled');
      return;
    }

    console.log('POS: Setting up keyboard barcode scanner');
    let barcodeBuffer = '';
    let lastKeyTime = Date.now();

    const handleKeyDown = (e) => {
      // The scanner listens in capture phase, before a dialog can handle Enter.
      if (e.target?.closest?.('dialog.quick-guide[open]')) {
        barcodeBuffer = '';
        return;
      }
      const currentTime = Date.now();
      const timeDiff = currentTime - lastKeyTime;
      lastKeyTime = currentTime;

      // If too much time has passed, reset buffer
      if (timeDiff > (settings?.hardware?.barcodeScanner?.scanTimeout || 150)) {
        barcodeBuffer = '';
      }

      if (!barcodeBuffer && (e.key === 'Enter' || e.key === ' ') && e.target?.closest?.('[data-quick-guide]')) return;

      // Only process if we're not in an input field
      const activeElement = document.activeElement;
      const isInputField = activeElement && (
        activeElement.tagName === 'INPUT' || 
        activeElement.tagName === 'TEXTAREA' ||
        activeElement.contentEditable === 'true'
      );

      if (isInputField) {
        return;
      }

      // Check if this is Enter key
      if (e.key === 'Enter' || e.keyCode === 13) {
        e.preventDefault();
        e.stopPropagation();
        
        const minLength = settings?.hardware?.barcodeScanner?.minLength || 3;
        console.log('POS: Enter pressed, buffer:', barcodeBuffer, 'minLength:', minLength);
        
        if (barcodeBuffer.length >= minLength) {
          console.log('POS: Processing barcode:', barcodeBuffer);
          // Use the current catalog/staff context, not the initial effect closure.
          barcodeHandlerRef.current?.(barcodeBuffer);
        } else {
          console.log('POS: Barcode too short, ignoring');
        }
        barcodeBuffer = '';
        return false;
      } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        // Regular character key
        e.preventDefault();
        e.stopPropagation();
        barcodeBuffer += e.key;
        return false;
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    console.log('POS: Keyboard scanner listener added');
    
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      console.log('POS: Keyboard scanner listener removed');
    };
  }, [settings?.hardware?.barcodeScanner,tablesOpen]);

  const updatePreviewOrder = async () => {
    // Live wallet orders are created and priced through the audited checkout endpoint.
    if (!isDemoSession && !isMerchantPreview) return;
    if (settings?.merchant_id === 'demo') {
      console.log('Demo Mode: Skipping updatePreviewOrder.');
      return;
    }
    try {
      const totals = calculateTotals();
      const orderData = {
        merchant_id: settings.merchant_id,
        location_id: activeLocationId || null,
        order_number: `PREVIEW-${stationId}`,
        station_id: stationId,
        station_name: stationName,
        customer_id: selectedCustomer?.id,
        customer_name: selectedCustomer?.name || "Walk-in Customer",
        items: cart.map(item => ({
          product_id: item?.id,
          product_name: item?.name,
          ...posOrderWeightFields(item),
          modifiers: item?.modifiers || [],
          item_total: (item?.itemTotal || 0) * (item?.quantity || 0),
          is_open_item: item?.is_open_item || false,
          ebt_eligible: item?.ebt_eligible || false,
          tippable: item?.tippable !== false, // Default to true if not specified
          age_restricted: item?.age_restricted || false,
          minimum_age: item?.minimum_age || null
        })),
        subtotal: parseFloat(totals.subtotal),
        tax_amount: parseFloat(totals.taxAmount),
        discount_amount: parseFloat(totals.discountAmount),
        surcharge_amount: parseFloat(totals.surchargeAmount),
        surcharge_label: totals.surchargeLabel,
        tip_amount: 0,
        total: parseFloat(totals.cardTotal),
        payment_method: "pending",
        status: "preview",
        pos_mode: posMode,
        table_number: tableNumber || null,
        location: posMode === "food_truck" ? "Mobile Location" : "Main Store",
        sent_to_customer_display: false, // FIXED: Set to false for preview orders
        sent_to_kitchen: false
      };

      // Find existing preview order for this station
      const existingPreviews = await openTILL.entities.Order.filter({
        merchant_id: settings.merchant_id,
        station_id: stationId,
        status: 'preview',
        ...(isDemoSession ? { is_demo: true } : {})
      });

      if (existingPreviews && existingPreviews.length > 0) {
        // Update the first one, delete any others
        const previewToUpdate = existingPreviews[0];
        await openTILL.entities.Order.update(previewToUpdate.id, orderData);
        setCurrentOrderId(previewToUpdate.id);
        console.log('POS: Updated preview order:', previewToUpdate.id);

        // Clean up any duplicate previews
        for (let i = 1; i < existingPreviews.length; i++) {
          try {
            await openTILL.entities.Order.delete(existingPreviews[i].id);
          } catch (e) {
            // Ignore errors when cleaning up duplicates
          }
        }
      } else {
        // No preview exists, create new one
        const createdOrder = await openTILL.entities.Order.create(orderData);
        setCurrentOrderId(createdOrder.id);
        console.log('POS: Created new preview order:', createdOrder.id);
      }
    } catch (error) {
      console.error('Error updating preview order:', error);
      // Don't show alert to user, just log it
    }
  };

  const clearPreview = async () => {
    if (settings?.merchant_id === 'demo') {
      console.log('Demo Mode: Skipping clearPreview.');
      return;
    }
    try {
      // Find and delete all preview orders for this station
      const existingPreviews = await openTILL.entities.Order.filter({
        merchant_id: settings.merchant_id,
        station_id: stationId,
        status: 'preview'
      });

      for (const preview of existingPreviews) {
        try {
          await openTILL.entities.Order.delete(preview.id);
        } catch (e) {
          // Ignore individual delete errors
        }
      }

      // **THE FIX**: DO NOT clear currentOrderId here. It's needed for polling.
      // The polling logic will handle clearing state if the order is truly gone.
      // setCurrentOrderId(null);
      // setOrder(null);
    } catch (error) {
      console.error('Error clearing preview orders:', error);
      // setCurrentOrderId(null);
      // setOrder(null);
    }
  };

  const loadProducts = async () => {
    if (loadingProductsRef.current) return;
    loadingProductsRef.current = true;

    try {
      console.log('POS: Loading products...');
      const productList = await openTILL.entities.Product.list();
      console.log(`POS: Loaded ${productList.length} products`);
      setProducts(productList.filter(p => p.is_active)); // Filter by posMode will happen in filteredProducts
    } catch (error) {
      console.error("Error loading products:", error);
      // Don't throw, just log - allow POS to work without products
      setProducts([]); // Ensure products array is empty if loading fails
    } finally {
      loadingProductsRef.current = false;
    }
  };

  const loadCustomers = async () => {
    if (loadingCustomersRef.current) return;
    loadingCustomersRef.current = true;

    try {
      console.log('POS: Loading customers...');
      const customerList = await openTILL.entities.Customer.list();
      console.log(`POS: Loaded ${customerList.length} customers`);
      setCustomers(customerList);
    } catch (error) {
      console.error("Error loading customers:", error);
      // Don't throw, allow POS to work without customers
      setCustomers([]); // Ensure customers array is empty if loading fails
    } finally {
      loadingCustomersRef.current = false;
    }
  };

  const loadDepartments = async () => {
    try {
      console.log('POS: Loading departments...');
      
      // Get merchant_id reliably
      let merchantId = settings?.merchant_id;
      if (!merchantId) {
        const pinUserJSON = localStorage.getItem('pinLoggedInUser');
        if (pinUserJSON) {
          try {
            const pinUser = JSON.parse(pinUserJSON);
            merchantId = pinUser.merchant_id;
          } catch (e) {
            console.error('Error parsing pinLoggedInUser:', e);
          }
        }
      }
      
      if (!merchantId || merchantId === 'demo') {
        console.log('POS: Demo mode, loading all departments');
        const departmentList = await openTILL.entities.Department.list();
        setDepartments(departmentList);
        return;
      }
      
      console.log('POS: Loading departments for merchant:', merchantId);
      const departmentList = await openTILL.entities.Department.filter({ merchant_id: merchantId });
      console.log(`POS: Loaded ${departmentList.length} departments`);
      
      // Sort by display_order
      departmentList.sort((a, b) => (a.display_order || 0) - (b.display_order || 0));
      
      console.log('POS: Department data:', departmentList.map(d => ({
        name: d.name,
        color: d.color,
        icon: d.icon
      })));
      
      setDepartments(departmentList);
    } catch (error) {
      console.error("Error loading departments:", error);
      setDepartments([]);
    }
  };

  const loadPendingOnlineOrders = async () => {
    if (settings?.merchant_id === 'demo') {
      console.log('Demo Mode: Skipping loadPendingOnlineOrders.');
      setPendingOnlineOrders([]);
      return;
    }
    if (loadingOrdersRef.current) return;
    loadingOrdersRef.current = true;

    try {
      let merchantId = settings?.merchant_id;
      if (!merchantId) {
        // Fallback for getting merchantId if settings isn't fully loaded yet
        const pinUserJSON = localStorage.getItem('pinLoggedInUser');
        if (pinUserJSON) {
          try {
            const pinUser = JSON.parse(pinUserJSON);
            merchantId = pinUser.merchant_id;
          } catch (e) {
            console.error('Error parsing pinLoggedInUser:', e);
          }
        }
      }

      if (!merchantId) {
        try {
          const user = await openTILL.auth.me();
          merchantId = user.merchant_id;
        } catch (e) {
          console.error('Error getting authenticated user:', e);
        }
      }

      if (!merchantId || merchantId === 'demo') return; // Exit if still no merchantId or in demo mode

      const orders = await openTILL.entities.OnlineOrder.filter({
        merchant_id: merchantId,
        status: 'pending',
        ...(isDemoSession ? { is_demo: true } : {})
      }, '-created_date');

      setPendingOnlineOrders(orders);
    } catch (error) {
      // Only log error, don't alert to avoid spam
      console.error('Error loading pending online orders:', error);
      setPendingOnlineOrders([]);
    } finally {
      loadingOrdersRef.current = false;
    }
  };

  const loadOpenTickets = async () => {
    if (settings?.merchant_id === 'demo') {
      console.log('Demo Mode: Skipping loadOpenTickets.');
      setOpenTickets([]);
      return;
    }
    if (!isKitchenDisplayEnabled) {
      console.log('Kitchen Display is not enabled, skipping loadOpenTickets.');
      setOpenTickets([]);
      return;
    }
    if (loadingTicketsRef.current) return;
    loadingTicketsRef.current = true;

    try {
      let merchantId = settings?.merchant_id;
      if (!merchantId) {
        // Fallback for getting merchantId if settings isn't fully loaded yet
        const pinUserJSON = localStorage.getItem('pinLoggedInUser');
        if (pinUserJSON) {
          try {
            const pinUser = JSON.parse(pinUserJSON);
            merchantId = pinUser.merchant_id;
          } catch (e) {
            console.error('Error parsing pinLoggedInUser:', e);
          }
        }
      }

      if (!merchantId) {
        try {
          const user = await openTILL.auth.me();
          merchantId = user.merchant_id;
        } catch (e) {
          console.error('Error getting authenticated user:', e);
        }
      }

      if (!merchantId || merchantId === 'demo') return; // Exit if still no merchantId or in demo mode

      const tickets = await openTILL.entities.Order.filter({
        merchant_id: merchantId,
        sent_to_kitchen: true,
        status: { $in: ['pending', 'processing'] },
        ...(isDemoSession ? { is_demo: true } : {})
      }, '-created_date');

      setOpenTickets(tickets);
    } catch (error) {
      // Only log error, don't alert to avoid spam
      console.error('Error loading open tickets:', error);
      setOpenTickets([]);
    } finally {
      loadingTicketsRef.current = false;
    }
  };

  const handleBarcodeScanned = async (barcode) => {
    console.log('POS: handleBarcodeScanned called with:', barcode);
    
    try {
      let processedBarcode = barcode.trim();
      if (settings?.hardware?.barcodeScanner?.prefix) {
        processedBarcode = processedBarcode.replace(settings.hardware.barcodeScanner.prefix, '');
      }

      console.log('POS: Processing barcode:', processedBarcode);
      console.log('POS: Available products:', products.length);
      
      // Log all product barcodes for debugging
      console.log('POS: Product barcodes in system:', products.map(p => ({
        name: p.name,
        sku: p.sku,
        barcode: p.barcode
      })));

      // Search for product with more flexible matching
      const product = products.find(p => {
        const matches = 
          p.sku?.trim() === processedBarcode ||
          p.barcode?.trim() === processedBarcode ||
          p.sku?.trim().toLowerCase() === processedBarcode.toLowerCase() ||
          p.barcode?.trim().toLowerCase() === processedBarcode.toLowerCase();
        
        if (matches) {
          console.log('POS: Match found:', p.name, 'SKU:', p.sku, 'Barcode:', p.barcode);
        }
        return matches;
      });

      if (product && product.is_active) {
        console.log('POS: Product found and active:', product.name);
        
        // Play success beep
        if (settings?.hardware?.barcodeScanner?.playBeep) {
          try {
            const audio = new Audio('data:audio/wav;base64,UklGRnoGAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQoGAACBhYqFbF1fdJivrJBhNjVgodDbq2EcBj+a2/LDciUFLIHO8tiJNwgZaLvt59NEAxQp+PwtjGcUf8fyxHksBSR3x/DdkiAChRevO3rrFUUBkaP5PbdoHBmGF0fPTguAyN5wu/hkEURD1as5PCvZtByaN1ffJfeSHP4JAAAEBAEAAQA==');
            audio.play().catch(() => {});
          } catch (e) {
            console.log('Audio play failed:', e);
          }
        }

        // Add to cart
        console.log('POS: Adding to cart...');
        addToCart(product, []);
        
        // Switch to products view
        setPosProductView('products');
        setIsCameraScannerOpen(false);
        
        // Visual feedback
        setScannerActive(true);
        setTimeout(() => setScannerActive(false), 500);
        
        console.log('POS: Product added successfully');
      } else {
        console.log('POS: Product not found for barcode:', processedBarcode);
        
        // Play error beep
        if (settings?.hardware?.barcodeScanner?.playBeep) {
          try {
            const audio = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=');
            audio.play().catch(() => {});
          } catch (e) {
            console.log('Audio play failed:', e);
          }
        }
        
        // Open quick create modal
        console.log('POS: Opening QuickCreateModal with barcode:', processedBarcode);
        setProductNotFoundDialog({
          isOpen: true,
          barcode: processedBarcode
        });
      }
    } catch (error) {
      console.error('POS: Error in handleBarcodeScanned:', error);
      alert(`Barcode scan error: ${error.message}`);
    }
  };

  barcodeHandlerRef.current = handleBarcodeScanned;

  const storedPaymentPending=provider=>{
    try{return !!JSON.parse(sessionStorage.getItem(`${provider==='stripe'?'opentill-stripe-pending':'opentill-paypal-counter'}:${settings?.merchant_id}:${stationId}`)||'null')?.key;}catch{return false;}
  };
  const hasPendingPayment=(resumingProvider=null)=>{
    const pending=(resumingProvider!=='paypal'&&(paypalPending||storedPaymentPending('paypal')))||(resumingProvider!=='stripe'&&(stripePending||storedPaymentPending('stripe')));
    if(pending)alert('Resume and resolve the pending card-reader or PayPal payment before editing this order or starting another payment.');
    return pending;
  };
  const addToCart = (product, modifiers = [], confirmedWeight = null) => {
    if(hasPendingPayment())return;
    if(product.pizza_config?.enabled&&!modifiers.some(m=>m.type==='pizza')){setPizzaProduct(product);return;}
    try {
      if (product.pricing_type === 'weight') {
        if (!requireStaff()) return;
        if (confirmedWeight === null) { setWeightProduct(product); return; }
        // Always derive price from the product, never from device-supplied amounts.
        product = weightedProduct(product, confirmedWeight);
      }
      console.log('POS: addToCart called with:', product.name);
      
      setCart(currentCart => {
        console.log('POS: Current cart length:', currentCart.length);
        
        // For open items, always add as a new line item (don't try to combine)
        if (product.is_open_item) {
          const newCart = [...currentCart];
          newCart.push({
            ...product,
            quantity: product.quantity || 1, // Ensure quantity is set for open items
            itemTotal: product.price * (product.quantity || 1) // Calculate itemTotal for open items
          });
          console.log('POS: Added open item, new cart length:', newCart.length);
          return newCart;
        }

        // Weight-priced items: always add as a new line (weight varies per entry)
        if (product.pricing_type === 'weight' && product._calculated_price != null) {
          const newCart = [...currentCart, {
            ...product,
            quantity: 1,
            modifiers: [],
            modifierTotal: 0,
            itemTotal: product._calculated_price,
            weight: product._weight,
            weight_unit: product._weight_unit,
            ebt_eligible: product.ebt_eligible || false,
            age_restricted: product.age_restricted || false,
            minimum_age: product.minimum_age || null
          }];
          console.log('POS: Added weight item, new cart length:', newCart.length);
          return newCart;
        }

        // For regular products, check if an identical item exists
        const existingItemIndex = currentCart.findIndex(
          item => item.id === product.id &&
          JSON.stringify(item.modifiers) === JSON.stringify(modifiers)
        );

        if (existingItemIndex > -1) {
          const newCart = [...currentCart];
          newCart[existingItemIndex].quantity += 1;
          console.log('POS: Increased quantity, new cart length:', newCart.length);
          return newCart;
        } else {
          const modifierTotal = modifiers.reduce((sum, mod) => sum + (mod?.price_adjustment || 0), 0);
          const newCart = [...currentCart, {
            ...product,
            quantity: 1,
            modifiers,
            modifierTotal,
            itemTotal: (product.price + modifierTotal),
            ebt_eligible: product.ebt_eligible || false,
            age_restricted: product.age_restricted || false,
            minimum_age: product.minimum_age || null
          }];
          console.log('POS: Added new item, new cart length:', newCart.length);
          return newCart;
        }
      });
    } catch (error) {
      console.error('POS: Error in addToCart:', error);
      alert(`Error adding to cart: ${error.message}`);
    }
  };

  const calculateTotals = () => {
    const pricingSettings = settings?.pricing_and_surcharge || {};
    const isDualPricingEnabled = pricingSettings.enable_dual_pricing || false;

    let subtotal = cart.reduce((sum, item) => {
      const itemTotal = item?.itemTotal || item?.price || 0; // Use item.price for open items
      const quantity = item?.quantity || 0;
      return sum + (itemTotal * quantity);
    }, 0);

    // Calculate EBT-eligible total
    let ebtEligibleTotal = cart.reduce((sum, item) => {
      if (item?.ebt_eligible) {
        const itemTotal = item?.itemTotal || item?.price || 0;
        const quantity = item?.quantity || 0;
        return sum + (itemTotal * quantity);
      }
      return sum;
    }, 0);

    const discountAmount = subtotal * (discountPercent / 100);
    const taxableAmount = subtotal - discountAmount;

    // Use merchant's tax rate, or default
    const taxRate = settings?.tax_rate ?? 0.08;
    const taxAmount = taxableAmount * taxRate;

    let surchargeAmount = 0;
    let surchargeLabel = '';

    // openTILL PAY sends the unadjusted total until the reader verifies the card.
    const totalsProvider = stripePending ? 'stripe' : cardProvider;
    if (totalsProvider === 'north' && isDualPricingEnabled && settings?.merchant_id !== 'demo') {
      // Use only the configured North fee schedule; do not inherit Stripe prices.
      const northRate = settings?.payment_gateways?.north?.processing_rate_percent ?? 0;
      const northFlat = settings?.payment_gateways?.north?.processing_flat_fee ?? 0;
      const platformFee = settings?.payment_gateways?.north?.platform_fee_percent ?? 0;

      const effectivePercent = northRate + platformFee;
      const effectiveFlat = northFlat;

      // 1. Apply flat fee
      if (effectiveFlat > 0) {
        surchargeAmount += effectiveFlat;
      }
      // 2. Apply percentage fee on the subtotal after discount
      let percent = effectivePercent / 100;

      // Enforce regional caps
      if (pricingSettings.region === 'US' && percent > 0.04) {
        percent = 0.04;
      } else if (pricingSettings.region === 'CA' && percent > 0.024) {
        percent = 0.024;
      }

      surchargeAmount += taxableAmount * percent;

      // Determine label based on region
      if (pricingSettings.region === 'CA') {
        surchargeLabel = 'Credit Card Processing Fee';
      } else { // Default to US/Other
        surchargeLabel = pricingSettings.pricing_mode === 'cash_discount' ? 'Non-Cash Adjustment' : 'Credit Surcharge';
      }
    }

    const cashTotal = taxableAmount + taxAmount;
    const cardTotal = cashTotal + surchargeAmount;

    return {
      subtotal: subtotal.toFixed(2),
      discountAmount: discountAmount.toFixed(2),
      taxAmount: taxAmount.toFixed(2),
      taxableAmount: taxableAmount.toFixed(2),
      cardProvider: totalsProvider,
      surchargeAmount: surchargeAmount.toFixed(2),
      surchargeLabel: surchargeAmount > 0 ? surchargeLabel : '',
      cashTotal: cashTotal.toFixed(2),
      cardTotal: cardTotal.toFixed(2),
      ebtEligibleTotal: ebtEligibleTotal.toFixed(2), // Added EBT eligible total
    };
  };

  const updateCartQuantity = (index, quantity) => {
    if(hasPendingPayment())return;
    if (quantity === 0) {
      setCart(cart.filter((_, i) => i !== index));
      return;
    }

    const newCart = [...cart];
    if (newCart[index]) {
      newCart[index].quantity = quantity;
      // For open items, itemTotal is just price * quantity, no modifiers
      if (newCart[index].is_open_item) {
        newCart[index].itemTotal = newCart[index].price;
      } else {
        newCart[index].itemTotal = ((newCart[index]?.price || 0) + (newCart[index]?.modifierTotal || 0));
      }
      setCart(newCart);
    }
  };

  const removeFromCart = (index) => {
    if(hasPendingPayment())return;
    if (!requireStaff()) return;
    const removed = cart[index];
    setCart(cart.filter((_, i) => i !== index));
    if (removed) logAction('order_modified', `Item voided by ${activeStaff?.full_name || 'staff'}`, { item: removed.name });
  };

  const handleDiscountChange = (v) => {
    if(hasPendingPayment())return;
    if (v > 0 && !requireStaff()) return;
    setDiscountPercent(v);
  };

  const checkAgeRestrictedItems = () => {
    const restrictedItems = cart.filter(item => item?.age_restricted);
    return restrictedItems;
  };

  const handleCheckout = async () => {
    if(hasPendingPayment())return;
    if (!requireStaff()) return;
    if (settings?.merchant_id === 'demo') {
      alert('Demo Mode: Checkout is simulated. Order would be processed here.');
      setShowPayment(false);
      setCart([]);
      setSelectedCustomer(null);
      setDiscountPercent(0);
      setTableNumber("");
      setCurrentOrderId(null);
      setOrder(null);
      setAgeVerificationData(null);
      setPosProductView('departments');
      setSelectedDepartment('all');
      return;
    }

    // Check for age-restricted items
    const restrictedItems = checkAgeRestrictedItems();

    // Only open age verification if there are restricted items AND age verification is enabled in settings
    if (restrictedItems.length > 0 && settings?.age_verification?.enabled !== false) {
      const maxAge = Math.max(...restrictedItems.map(item => item.minimum_age || 21));
      setIsAgeVerificationOpen(true);
      return;
    }

    // Show payment choice dialog
    setShowPaymentChoice(true);
    setWaitingForCustomer(false);
    setCustomerSelectedMethod(null);
  };

  const handleAgeVerified = (verificationData) => {
    setAgeVerificationData(verificationData);
    setIsAgeVerificationOpen(false);
    
    // After age verification, show payment choice
    setShowPaymentChoice(true);
    setWaitingForCustomer(false);
    setCustomerSelectedMethod(null);
  };

  const handleCashPayment = () => {
    if(hasPendingPayment())return;
    // Close choice dialog and open cash payment modal directly
    setShowPaymentChoice(false);
    setShowPayment(true);
  };

  const handleEbtPayment = () => {
    if(hasPendingPayment())return;
    if (!ebtAvailable) { alert('EBT / SNAP payments are coming soon.'); return; }
    // Close choice dialog and open payment modal with EBT pre-selected
    setShowPaymentChoice(false);
    setShowPayment(true);
    // Set a flag so PaymentModal knows to show EBT
    window.posShowEbtPayment = true;
  };

  // Set up callback for EBT payment from dialog
  useEffect(() => {
    window.posEbtPaymentCallback = handleEbtPayment;
    return () => {
      delete window.posEbtPaymentCallback;
    };
  }, [ebtAvailable]);

  const walletCheckoutAttempt = useRef({fingerprint:null,key:null});
  const prepareWalletOrder = async (forDisplay) => {
    const totals = calculateTotals();
    const payload = {
      merchant_id: settings.merchant_id,station_id:stationId,for_display:forDisplay,
      order_data: {
        items:cart.map(item=>({product_id:item.id,quantity:posCheckoutQuantity(item),modifiers:item.modifiers||[],is_open_item:item.is_open_item||false,unit_price:item.price})),
        discount_amount:Number(totals.discountAmount),tip_amount:Number(order?.tip_amount||0),
        customer_id:selectedCustomer?.id||null,table_number:tableNumber||null,
        age_verification:ageVerificationData||null,
        total:Number(totals.cashTotal)+Number(order?.tip_amount||0),
      },
    };
    const fingerprint=JSON.stringify(payload);
    if(walletCheckoutAttempt.current.fingerprint!==fingerprint)walletCheckoutAttempt.current={fingerprint,key:(crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','')};
    const {data}=await openTILL.functions.invoke('createSolanaPOSOrder',{...payload,order_id:currentOrderId||undefined,checkout_key:walletCheckoutAttempt.current.key});
    if(!data?.success||!data.order)throw new Error('Could not prepare this order');
    setCurrentOrderId(data.order.id);setOrder(data.order);return data.order;
  };

  const handleCustomerTerminal = async () => {
    if(hasPendingPayment())return;
    if (!requireStaff()) return;
    if (!isDemoSession && !isMerchantPreview) {
      try {
        await prepareWalletOrder(true);
        setShowPaymentChoice(true);setWaitingForCustomer(true);setCustomerSelectedMethod(null);
      } catch (error) { alert(error.message || 'Could not send the order to the customer display.'); }
      return;
    }
    try {
      console.log('POS: Starting customer terminal flow with order:', currentOrderId);
      
      if (!currentOrderId) {
        alert('No order found. Please add items to cart first.');
        return;
      }

      // Check if cart has tippable items
      const hasTippableItems = cart.some(item => item.tippable !== false);
      
      // Update order to move to customer display — reset sent_to_customer_display
      // so any connected display (stationary CD or mobile phone) picks it up
      // automatically via polling.
      const updateData = {
        // If there are tippable items, status should be 'approval' to allow tip selection.
        // If not, it goes straight to 'ready_for_payment'.
        status: hasTippableItems ? 'approval' : 'ready_for_payment',
        sent_to_customer_display: false // Will be picked up by customer display
      };

      console.log('POS: Updating order for customer terminal:', updateData);
      await openTILL.entities.Order.update(currentOrderId, updateData);
      
      // Show waiting state
      setShowPaymentChoice(true);
      setWaitingForCustomer(true);
      
      console.log('POS: Order sent to customer display');
    } catch (error) {
      console.error('Error connecting to customer display or updating order status:', error);
      alert('Error connecting to customer display. Please try again.');
    }
  };

  const solanaBusy = useRef(false);
  const handleSolanaPayment = async () => {
    if(hasPendingPayment())return;
    if (!requireStaff() || solanaBusy.current) return;
    if (isDemoSession) { setShowPaymentChoice(false); setShowPayment(true); return; }
    if ((!isDemoSession && !solanaPayAvailable) || !settings?.solana_pay?.enabled || !settings?.solana_pay?.wallet_address) { alert('Enable Solana Pay and configure the merchant receiving wallet in Settings first.'); return; }
    if (!cart.length) { alert('Add items to the order first.'); return; }
    solanaBusy.current = true;
    try {
      const payableOrder = await prepareWalletOrder(false);
      setSolanaPayOrder(payableOrder);setShowPaymentChoice(false);setShowPayment(false);
    } catch (error) { alert(error.message || 'Could not prepare Solana Pay.'); }
    finally { solanaBusy.current = false; }
  };

  const terminalBusy=useRef(false);
  const attemptedDisplay=useRef(null);
  const [lastReceipt,setLastReceipt]=useState(null);
  useEffect(()=>{
    setPayPalPaymentOpen(false);setPayPalOrderData(null);setPayPalOrderScope(null);
    setStripePaymentOpen(false);setStripeOrderData(null);setStripeOrderScope(null);
    setPayPalPending(storedPaymentPending('paypal'));setStripePending(storedPaymentPending('stripe'));
  },[settings?.merchant_id,stationId]);
  const closeStripePayment=()=>{
    setStripePaymentOpen(false);
    const pending=storedPaymentPending('stripe');setStripePending(pending);
    if(!pending){setStripeOrderData(null);setStripeOrderScope(null);}
  };
  const handleStripePrepared=prepared=>{
    if(paymentScopeRef.current!==stripeOrderScope||prepared?.merchant_id!==settings?.merchant_id)return;
    setCurrentOrderId(prepared.id);setOrder(prepared);setStripePending(true);
  };
  const handleStripePaid=result=>{
    if(paymentScopeRef.current!==stripeOrderScope||!result?.paid||!result.order_id||result.order?.merchant_id!==settings?.merchant_id)return;
    setLastReceipt(result.order_id);setStripePaymentOpen(false);setStripeOrderData(null);setStripeOrderScope(null);setStripePending(false);setWaitingForCustomer(false);
    setCurrentOrderId(null);setOrder(null);setCart([]);setDiscountPercent(0);setSelectedCustomer(null);setTableNumber('');
  };
  const handleStripeCancelled=()=>{
    if(paymentScopeRef.current!==stripeOrderScope)return;
    closeStripePayment();setStripePending(false);
    if(stripePending){setCurrentOrderId(null);setOrder(null);setWaitingForCustomer(false);}
  };
  const closePayPalPayment=()=>{
    setPayPalPaymentOpen(false);
    let pending=false;
    try{pending=!!JSON.parse(sessionStorage.getItem(`opentill-paypal-counter:${settings?.merchant_id}:${stationId}`)||'null')?.key;}catch{}
    setPayPalPending(pending);
    if(!pending){setPayPalOrderData(null);setPayPalOrderScope(null);}
  };
  const handlePayPalPayment=()=>{
    if(hasPendingPayment('paypal'))return;
    const resumePayPal=paypalPending||storedPaymentPending('paypal');
    if(!requireStaff())return;
    if(!staffProof){lock();return;}
    if(!paypalCounterAvailable&&!resumePayPal){alert('Connect and enable PayPal in Payments first.');return;}
    if(!stationId||isDemo||isDemoSession){alert('Use an active merchant station for PayPal checkout.');return;}
    if(!cart.length&&!resumePayPal){alert('Add products first.');return;}
    if(!paypalOrderData){
      const totals=calculateTotals();
      setPayPalOrderData({
        items:cart.map(item=>({product_id:item.id,quantity:posCheckoutQuantity(item),modifiers:item.modifiers||[],is_open_item:item.is_open_item||false,unit_price:item.price})),
        discount_amount:Number(totals.discountAmount),tip_amount:Number(order?.tip_amount||0),surcharge_amount:0,
        customer_id:selectedCustomer?.id||null,table_number:tableNumber||null,age_verification:ageVerificationData||null,
        total:Number(totals.cashTotal)+Number(order?.tip_amount||0),
      });
    }
    setPayPalOrderScope(`${settings?.merchant_id}:${stationId}`);
    setShowPaymentChoice(false);setShowPayment(false);setPayPalPaymentOpen(true);
  };
  const handleCardPayment=async (fromDisplay=false) => {
    const resumeStripe=stripePending||storedPaymentPending('stripe');
    if(hasPendingPayment(cardProvider==='stripe'||resumeStripe?'stripe':null))return;
    if (!cardsAvailable && !isDemoSession && !resumeStripe) { alert('Credit / debit card payments are coming soon.'); return; }
    if(!requireStaff() || terminalBusy.current)return;
    if(isDemoSession){setShowPaymentChoice(false);setShowPayment(true);return;}
    if(cardProvider==='stripe'||resumeStripe){
      if(!staffProof){lock();return;}
      if(!cart.length&&!resumeStripe||!stationId||isDemo){alert('Add products at an active merchant station first.');return;}
      if(!stripeOrderData){
        const totals=calculateTotals();
        // The server verifies this base against the catalog. Never carry a
        // previous provider's fee, price estimate, or pending adjustment.
        const baseCents = Math.round(Number(totals.cashTotal) * 100);
        const tipCents = Math.round(Number(order?.tip_amount || 0) * 100);
        setStripeOrderData({
          items:cart.map(item=>({product_id:item.id,quantity:posCheckoutQuantity(item),modifiers:item.modifiers||[],is_open_item:item.is_open_item||false,unit_price:item.price})),
          discount_amount:Number(totals.discountAmount),tip_amount:Number(order?.tip_amount||0),surcharge_amount:0,
          customer_id:selectedCustomer?.id||null,table_number:tableNumber||null,age_verification:ageVerificationData||null,
          total:(baseCents + tipCents) / 100,
        });
      }
      setStripeOrderScope(`${settings?.merchant_id}:${stationId}`);
      setShowPaymentChoice(false);setShowPayment(false);setStripePaymentOpen(true);return;
    }
    if(!currentOrderId || isDemo){alert('Start an order in a merchant station first.');return;}
    terminalBusy.current=true;
    try{
      if(!fromDisplay && order?.status!=='ready_for_payment')await openTILL.entities.Order.update(currentOrderId,{status:'ready_for_payment'});
      const {data}=await openTILL.functions.invoke('startNorthTerminalPayment',{
        merchant_id:settings.merchant_id,order_id:currentOrderId,from_display:fromDisplay===true
      });
      if(data.status!=='paid')throw new Error(data.status==='declined'?'The terminal declined this payment.':'Payment is not confirmed. Check the provider transaction before trying again.');
      setLastReceipt(currentOrderId);setShowPayment(false);setShowPaymentChoice(false);setWaitingForCustomer(false);
      setCurrentOrderId(null);setOrder(null);setCart([]);setDiscountPercent(0);setSelectedCustomer(null);setTableNumber('');
    }catch(e){alert(e.message || 'Check terminal payment status before retrying.');}
    finally{terminalBusy.current=false;}
  };
  useEffect(()=>{
    if(isDemoSession || !waitingForCustomer || !order || order.id!==currentOrderId ||
       order.status!=='payment_in_progress' || order.payment_method!=='card' || attemptedDisplay.current===order.id)return;
    attemptedDisplay.current=order.id;
    void handleCardPayment(true);
  },[order,waitingForCustomer,currentOrderId,isDemoSession,cardsAvailable,cardProvider]);

  const startInteractivePaymentFlow = async () => {
    if(hasPendingPayment())return;
    if (isDemoSession) { setShowPaymentChoice(false); setShowPayment(true); return; }
    if (!openTILL.auth.isMerchantPreview()) { await handleCustomerTerminal(); return; }
    if (settings?.merchant_id === 'demo') {
      alert('Demo Mode: Interactive payment flow not available.');
      return;
    }
    if (!currentOrderId || cart.length === 0) {
      alert("Cannot proceed to payment with an empty cart. Please add items or ensure an order preview exists.");
      return;
    }
    try {
      // This is the "handshake" that starts the customer-facing flow
      await openTILL.entities.Order.update(currentOrderId, { status: 'ready_for_payment' });
      // The POS will now wait for the customer to choose a payment method.
      // If they choose 'card', the status will eventually become 'payment_in_progress'
      // which will trigger the useEffect to open the payment modal.
      setShowPayment(false); // Close the modal after initiating
    } catch (error) {
      console.error("Error starting payment flow:", error);
      alert("Could not connect to customer display or update order. Please try again.");
    }
  };

  const processOrder = async (paymentData) => {
    if(hasPendingPayment())return;
    if (!isDemoSession && ((!cardsAvailable && (paymentData?.method === 'card' || paymentData?.otherMethod === 'card')) || (!ebtAvailable && (paymentData?.method === 'ebt' || Number(paymentData?.ebtAmount) > 0)))) { alert('This payment method is coming soon. Choose an available payment method.'); return; }
    if (!requireStaff()) return;
    if (settings?.merchant_id === 'demo') {
      alert('Demo Mode: Order would be processed here');
      setCart([]);
      setSelectedCustomer(null);
      setDiscountPercent(0);
      setShowPayment(false);
      setCurrentOrderId(null);
      setOrder(null);
      setAgeVerificationData(null);
      setPosProductView('departments');
      setSelectedDepartment('all');
      setShowPaymentChoice(false);
      setWaitingForCustomer(false);
      setCustomerSelectedMethod(null);
      return;
    }
    try {
      const totals = calculateTotals();
      const orderNumber = `POS-${Date.now()}`;

      let merchantId = settings?.merchant_id;
      if (!merchantId) {
        const pinUserJSON = localStorage.getItem('pinLoggedInUser');
        if (pinUserJSON) {
          try {
            const pinUser = JSON.parse(pinUserJSON);
            merchantId = pinUser.merchant_id;
          } catch (e) {
            console.error('Error parsing pinLoggedInUser:', e);
          }
        }
      }

      if (!merchantId) {
        try {
          const userAuthData = await openTILL.auth.me();
          merchantId = userAuthData.merchant_id;
        } catch (e) {
          console.error('Error getting authenticated user:', e);
        }
      }

      if (!merchantId) {
        throw new Error("Merchant ID not found. Cannot process order.");
      }

      const orderData = {
        merchant_id: merchantId,
        location_id: activeLocationId || null,
        order_number: orderNumber,
        station_id: stationId,
        station_name: stationName,
        customer_id: selectedCustomer?.id,
        customer_name: selectedCustomer?.name || "Walk-in Customer",
        items: cart.map(item => ({
          product_id: item?.id,
          product_name: item?.name,
          ...posOrderWeightFields(item),
          modifiers: item?.modifiers || [],
          item_total: (item?.itemTotal || 0) * (item?.quantity || 0),
          is_open_item: item?.is_open_item || false, // Persist open item status
          ebt_eligible: item?.ebt_eligible || false, // Persist EBT eligibility
          age_restricted: item?.age_restricted || false, // Persist age restriction
          minimum_age: item?.minimum_age || null // Persist minimum age
        })),
        subtotal: parseFloat(totals.subtotal),
        tax_amount: parseFloat(totals.taxAmount),
        discount_amount: parseFloat(totals.discountAmount),
        surcharge_amount: paymentData?.method === 'card' ? Number(totals.surchargeAmount) : 0,
        surcharge_label: paymentData?.method === 'card' ? totals.surchargeLabel : '',
        tip_amount: paymentData?.tipAmount || 0,
        // The total amount for the order from all payment methods combined
        total: paymentData?.total || 0, // This should be the true total paid from the modal
        ebt_amount: paymentData?.ebtAmount || 0, // Amount paid with EBT
        ebt_eligible_total: parseFloat(totals.ebtEligibleTotal), // Total items eligible for EBT
        payment_method: paymentData?.method || 'cash',
        payment_details: paymentData?.details || {}, // Store additional payment details (e.g., change due, card info)
        status: isKitchenDisplayEnabled ? "pending" : "completed",
        pos_mode: posMode,
        table_number: tableNumber || null,
        location: posMode === "food_truck" ? "Mobile Location" : "Main Store",
        sent_to_customer_display: true,
        sent_to_kitchen: isKitchenDisplayEnabled // Only send to kitchen if enabled
      };

      // Add cash payment details if applicable
      if (paymentData?.method === 'cash' && paymentData?.change > 0) {
        orderData.payment_details = {
          ...orderData.payment_details,
          cash_received: paymentData.cashReceived,
          change_due: paymentData.change
        };
      }

      // Add age verification data if applicable
      if (ageVerificationData) {
        let verifiedByUser = activeStaff;
        if (!verifiedByUser) {
          try { verifiedByUser = JSON.parse(localStorage.getItem('pinLoggedInUser') || 'null'); } catch (e) { /* ignore */ }
        }
        if (!verifiedByUser) verifiedByUser = { id: 'unknown', full_name: 'Unknown Cashier' };

        orderData.age_verification = {
          ...ageVerificationData,
          verified_by_user_id: verifiedByUser.id,
          verified_by_user_name: verifiedByUser.full_name,
          verified_at: new Date().toISOString()
        };
      }


      // If there's an existing order (from preview or ticket), update it. Otherwise, create.
      let finalOrder;
      // THE FIX: Ensure we use the correct ID from the `order` object.
      // If `order` object is loaded from a ticket or preview, its `id` is the `currentOrderId`.
      // If `currentOrderId` is set and `order` is null, it means it's a new order that has a preview in the DB.
      if (order?.id) { // Prefer the full order object if available
        finalOrder = await openTILL.entities.Order.update(order.id, orderData);
      } else if (currentOrderId) { // Fallback to currentOrderId if order object is not fully populated (e.g. from preview creation)
        finalOrder = await openTILL.entities.Order.update(currentOrderId, orderData);
      } else {
        finalOrder = await openTILL.entities.Order.create(orderData);
      }

      if(isDemoSession)setLastReceipt(finalOrder.id || currentOrderId);
      // If the original order was from an open ticket, we mark it as completed
      if (order?.source === 'open_ticket' && order?.id) {
        await openTILL.entities.Order.update(order.id, { status: 'completed' });
      }

      // Connect EBT checkout to the processor (records manual transactions,
      // authorizes integrated ones). Non-fatal: the order is already saved.
      if (!isDemoSession && (paymentData?.method === 'ebt' || (paymentData?.method === 'split' && (paymentData?.ebtAmount || 0) > 0))) {
        try {
          const { data: ebtResult } = await openTILL.functions.invoke('processEBTPayment', {
            merchantId: merchantId,
            orderId: finalOrder?.id || currentOrderId || order?.id,
            action: 'purchase',
            amount: paymentData.ebtAmount || 0,
            approvalCode: paymentData?.details?.ebt_approval_code || '',
            ebtCardNumber: paymentData?.details?.ebt_card_last_4 || '',
          });
          if (!ebtResult?.success) {
            console.warn('EBT processor returned non-success:', ebtResult);
          }
        } catch (ebtErr) {
          console.error('processEBTPayment failed:', ebtErr);
        }
      }

      if (selectedCustomer) {
        const pointsEarned = Math.floor(parseFloat(totals.cardTotal) / 10);
        await openTILL.entities.Customer.update(selectedCustomer.id, {
          loyalty_points: (selectedCustomer?.loyalty_points || 0) + pointsEarned,
          total_spent: (selectedCustomer?.total_spent || 0) + parseFloat(totals.cardTotal),
          visit_count: (selectedCustomer?.visit_count || 0) + 1
        });
      }

      // Clear cart and reset state
      setCart([]);
      setSelectedCustomer(null);
      setDiscountPercent(0);
      setTableNumber("");
      setShowPayment(false);
      setCurrentOrderId(null);
      setOrder(null); // Explicitly clear the full order object
      setAgeVerificationData(null); // Clear age verification data after order completion
      setPosProductView('departments'); // Go back to departments after processing order
      setSelectedDepartment('all');
      setShowPaymentChoice(false);
      setWaitingForCustomer(false);
      setCustomerSelectedMethod(null);

      let successMessage = isDemoSession
        ? `Demo order ${orderData.order_number} saved.\n✓ Simulated payment — no funds moved`
        : `Order ${orderData.order_number} processed successfully!\n✓ Payment received`;
      if (isKitchenDisplayEnabled) {
        successMessage += `\n✓ Sent to kitchen`;
      }


      if (paymentData?.method === 'ebt') {
        successMessage += `\n✓ EBT Payment: $${(paymentData.ebtAmount || 0).toFixed(2)}`;
        if ((paymentData.otherAmount || 0) > 0) {
          successMessage += `\n✓ Other Payment: $${(paymentData.otherAmount || 0).toFixed(2)}`;
        }
      }

      if ((paymentData?.change || 0) > 0) {
        successMessage += `\n\nChange due: $${(paymentData.change || 0).toFixed(2)}`;
      }

      logAction('payment_confirmed', `Order ${orderData.order_number} processed by ${activeStaff?.full_name || 'staff'}`, { order_number: orderData.order_number, total: orderData.total, payment_method: orderData.payment_method });

      alert(successMessage);

      if (viewMode === 'open_tickets') {
        loadOpenTickets();
      }
    } catch (error) {
      console.error("Error processing order:", error);
      alert(`Error processing order: ${error.message}`);
    }
  };

  const sendToKitchen = async () => {
    if(hasPendingPayment())return;
    if (!requireStaff()) return;
    if (settings?.merchant_id === 'demo') {
      alert('Demo Mode: Order would be sent to kitchen here.');
      setCart([]);
      setSelectedCustomer(null);
      setDiscountPercent(0);
      setCurrentOrderId(null);
      setOrder(null);
      setPosProductView('departments');
      setSelectedDepartment('all');
      return;
    }
    try {
      if (cart.length === 0) {
        alert('Cannot send empty order to kitchen');
        return;
      }
      if (!isKitchenDisplayEnabled) {
        alert('Kitchen display is not enabled in settings.');
        return;
      }

      const totals = calculateTotals();
      const orderNumber = tableNumber
        ? `TABLE-${tableNumber}-${Date.now()}`
        : `ORDER-${Date.now()}`;

      let merchantId = settings?.merchant_id;
      if (!merchantId) {
        const pinUserJSON = localStorage.getItem('pinLoggedInUser');
        if (pinUserJSON) {
          try {
            const pinUser = JSON.parse(pinUserJSON);
            merchantId = pinUser.merchant_id;
          } catch (e) {
            console.error('Error parsing pinLoggedInUser:', e);
          }
        }
      }

      if (!merchantId) {
        try {
          const userAuthData = await openTILL.auth.me();
          merchantId = userAuthData.merchant_id;
        } catch (e) {
          console.error('Error getting authenticated user:', e);
        }
      }

      if (!merchantId) {
        throw new Error("Merchant ID not found. Cannot send to kitchen.");
      }

      const orderData = {
        merchant_id: merchantId,
        location_id: activeLocationId || null,
        order_number: orderNumber,
        station_id: stationId,
        station_name: stationName,
        customer_id: selectedCustomer?.id,
        customer_name: selectedCustomer?.name || "Walk-in Customer",
        items: cart.map(item => ({
          product_id: item?.id,
          product_name: item?.name,
          ...posOrderWeightFields(item),
          modifiers: item?.modifiers || [],
          item_total: (item?.itemTotal || 0) * (item?.quantity || 0),
          is_open_item: item?.is_open_item || false,
          ebt_eligible: item?.ebt_eligible || false, // Persist EBT eligibility
          age_restricted: item?.age_restricted || false, // Persist age restriction
          minimum_age: item?.minimum_age || null // Persist minimum age
        })),
        subtotal: parseFloat(totals.subtotal),
        tax_amount: parseFloat(totals.taxAmount),
        discount_amount: parseFloat(totals.discountAmount),
        tip_amount: 0,
        total: parseFloat(totals.cardTotal), // When sending to kitchen, typically the card total is what's being 'held'
        payment_method: "pending",
        status: "pending",
        pos_mode: posMode,
        table_number: tableNumber || null,
        location: posMode === "food_truck" ? "Mobile Location" : "Main Store",
        sent_to_customer_display: false,
        sent_to_kitchen: true
      };

      if (currentOrderId) {
        await openTILL.entities.Order.update(currentOrderId, orderData);
      } else {
        await openTILL.entities.Order.create(orderData);
      }

      setCart([]);
      setSelectedCustomer(null);
      setDiscountPercent(0);
      setCurrentOrderId(null);
      setOrder(null); // Clear the order state
      setPosProductView('departments'); // Go back to departments after sending to kitchen
      setSelectedDepartment('all');


      logAction('order_modified', `Order sent to kitchen by ${activeStaff?.full_name || 'staff'}`, { table_number: tableNumber });

      alert(tableNumber ? `Order sent to kitchen for Table ${tableNumber}` : 'Order sent to kitchen');

      await loadOpenTickets();
    } catch (error) {
      console.error("Error sending to kitchen:", error);
      alert(`Error sending to kitchen: ${error.message}`);
    }
  };

  const acceptOnlineOrder = async (onlineOrder) => {
    if (!requireStaff()) return;
    if (settings?.merchant_id === 'demo') {
      alert(`Demo Mode: Online order ${onlineOrder.order_number} accepted (simulated).`);
      await loadPendingOnlineOrders(); // Simulate reload
      await loadOpenTickets(); // Simulate reload
      return;
    }
    try {
      await openTILL.entities.OnlineOrder.update(onlineOrder.id, {
        status: 'confirmed'
      });

      let merchantId = settings?.merchant_id;
      if (!merchantId) {
        const pinUserJSON = localStorage.getItem('pinLoggedInUser');
        if (pinUserJSON) {
          const pinUser = JSON.parse(pinUserJSON);
          merchantId = pinUser.merchant_id;
        }
      }

      if (!merchantId) {
        const user = await openTILL.auth.me();
        merchantId = user.merchant_id;
      }

      const orderData = {
        merchant_id: merchantId,
        order_number: onlineOrder.order_number,
        station_id: stationId,
        station_name: 'Online',
        customer_id: null,
        customer_name: onlineOrder.customer_name,
        items: onlineOrder.items.map(item => ({
          ...item,
          ebt_eligible: item.ebt_eligible || false,
          age_restricted: item.age_restricted || false,
          minimum_age: item.minimum_age || null
        })),
        subtotal: onlineOrder.subtotal,
        tax_amount: onlineOrder.tax_amount,
        discount_amount: onlineOrder.discount_amount || 0,
        tip_amount: onlineOrder.tip_amount || 0,
        total: onlineOrder.total,
        ebt_amount: onlineOrder.ebt_amount || 0,
        ebt_eligible_total: onlineOrder.ebt_eligible_total || 0,
        payment_method: onlineOrder.payment_method || "online",
        payment_details: onlineOrder.payment_details || {},
        status: "pending",
        pos_mode: "quick_service",
        table_number: null,
        location: "Online Order",
        sent_to_customer_display: false,
        sent_to_kitchen: isKitchenDisplayEnabled, // Only send to kitchen if enabled
        online_order_id: onlineOrder.id,
        fulfillment_type: onlineOrder.fulfillment_type,
        delivery_address: onlineOrder.delivery_address,
        special_instructions: onlineOrder.special_instructions,
        requested_time: onlineOrder.requested_time
      };

      await openTILL.entities.Order.create(orderData);

      alert(`Online order ${onlineOrder.order_number} accepted and sent to kitchen!`);

      await loadPendingOnlineOrders();
      await loadOpenTickets();
    } catch (error) {
      console.error('Error accepting online order:', error);
      alert(`Error accepting order: ${error.message}`);
    }
  };

  const rejectOnlineOrder = async (onlineOrder, reason) => {
    if (settings?.merchant_id === 'demo') {
      alert(`Demo Mode: Online order ${onlineOrder.order_number} rejected (simulated).`);
      await loadPendingOnlineOrders(); // Simulate reload
      return;
    }
    try {
      await openTILL.entities.OnlineOrder.update(onlineOrder.id, {
        status: 'cancelled',
        cancellation_reason: reason || 'Rejected by merchant'
      });

      alert(`Online order ${onlineOrder.order_number} rejected`);

      await loadPendingOnlineOrders();
    } catch (error) {
      console.error('Error rejecting online order:', error);
      alert(`Error rejecting order: ${error.message}`);
    }
  };

  const processTicketPayment = (ticket) => {
    if(hasPendingPayment())return;
    if (!requireStaff()) return;
    if (settings?.merchant_id === 'demo') {
      alert('Demo Mode: Processing ticket payment (simulated).');
      setCart([]);
      setSelectedCustomer(null);
      setDiscountPercent(0);
      setTableNumber("");
      setCurrentOrderId(null);
      setOrder(null);
      setPosProductView('departments');
      setSelectedDepartment('all');
      return;
    }
    let restoredCart;
    try { restoredCart = ticket.items.map(item => ({
      id: item.product_id,
      name: item.product_name,
      price: item.unit_price,
      quantity: item.quantity,
      modifiers: item.modifiers || [],
      modifierTotal: (item.modifiers || []).reduce((sum, mod) => sum + (mod?.price_adjustment || 0), 0),
      itemTotal: item.unit_price + (item.modifiers || []).reduce((sum, mod) => sum + (mod?.price_adjustment || 0), 0),
      is_open_item: item.is_open_item || false, // Preserve open item status from ticket
      ebt_eligible: item.ebt_eligible || false, // Preserve EBT eligibility
      age_restricted: item.age_restricted || false, // Preserve age restriction
      minimum_age: item.minimum_age || null, // Preserve minimum age
      ...restoreWeighedCartLine(item, products.find(product => product.id === item.product_id))
    })); }
    catch (error) { alert(error.message || 'Could not restore held weights. Reweigh the affected items.'); return; }
    setCart(restoredCart);

    setTableNumber(ticket.table_number || '');
    setDiscountPercent(ticket.subtotal > 0 ? (ticket.discount_amount / ticket.subtotal) * 100 : 0);
    setCurrentOrderId(ticket.id); // Set the current order ID to the ticket ID
    setOrder(ticket); // Load the entire ticket object into `order` state
    setSelectedCustomer(ticket.customer_id ? { id: ticket.customer_id, name: ticket.customer_name } : null);
    setViewMode('pos');
    // setShowPayment(true); // Don't show payment modal immediately, let the interactive flow handle it
    setPosProductView('departments'); // Ensure starting with departments when loading a ticket
    setSelectedDepartment('all');
  };

  const handleCreateProduct = async (productData) => {
    if (settings?.merchant_id === 'demo') {
      console.log('Demo Mode: Simulating product creation');
      alert('Demo Mode: Product creation simulated');
      addToCart({
        id: `DEMO-${Date.now()}`,
        name: productData.name,
        price: productData.price,
        is_active: true,
        ebt_eligible: productData.ebt_eligible || false,
        age_restricted: productData.age_restricted || false,
        minimum_age: productData.minimum_age || 21,
        department: productData.department || 'all'
      }, []);
      setProductNotFoundDialog({ isOpen: false, barcode: '' });
      return;
    }
    
    try {
      console.log('POS: Creating new product:', productData);
      const newProduct = await openTILL.entities.Product.create(productData);
      console.log('POS: Product created:', newProduct);

      // Reload products list
      const productList = await openTILL.entities.Product.list();
      setProducts(productList.filter(p => p.is_active));
      console.log('POS: Product list reloaded');

      // Automatically add the new product to cart
      addToCart(newProduct, []);
      
      setPosProductView('products');
      setSelectedDepartment(newProduct.department || 'all');

      // Visual feedback
      setScannerActive(true);
      setTimeout(() => setScannerActive(false), 500);
      setProductNotFoundDialog({ isOpen: false, barcode: '' });
      
      // Show success feedback
      if (settings?.hardware?.barcodeScanner?.playBeep) {
        const audio = new Audio('data:audio/wav;base64,UklGRnoGAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQoGAACBhYqFbF1fdJivrJBhNjVgodDbq2EcBj+a2/LDciUFLIHO8tiJNwgZaLvt59NEAxQp+PwtjGcUf8fyxHksBSR3x/DdkiAChRevO3rrFUUBkaP5PbdoHBmGF0fPTguAyN5wu/hkEURD1as5PCvZtByaN1ffJfeSHP4JAAAEBAEAAQA==');
        audio.play().catch(() => {});
      }

      console.log('POS: Product created and added to cart successfully');
    } catch (error) {
      console.error('POS: Error creating product:', error);
      alert('Error creating product: ' + error.message);
    }
  };

  const filteredProducts = useMemo(() => {
    if (!products || !Array.isArray(products)) return [];
    return products.filter(product => {
      if (!product) return false;
      const matchesSearch = (product.name || '').toLowerCase().includes((searchTerm || '').toLowerCase());
      const matchesDepartment = selectedDepartment === "all" || product.department === selectedDepartment;
      const matchesPosMode = !product.pos_mode || product.pos_mode.includes(posMode);
      // Multi-location: standalone locations show only their own catalog;
      // shared locations show the merchant catalog (null location_id) plus their own.
      const matchesLocation = !isMultiLocation || !activeLocation
        ? true
        : activeLocation.catalog_mode === 'standalone'
          ? product.location_id === activeLocationId
          : !product.location_id || product.location_id === activeLocationId;
      return matchesSearch && matchesDepartment && matchesPosMode && matchesLocation;
    });
  }, [products, selectedDepartment, searchTerm, posMode, isMultiLocation, activeLocation, activeLocationId]);

  // categories useMemo removed as we are now using departments
  const isCameraScannerEnabled = settings?.hardware?.barcodeScanner?.enabled && settings.hardware.barcodeScanner.type === 'camera';

  const handleSelectDepartment = (deptName) => {
    setSelectedDepartment(deptName);
    setPosProductView('products');
  };

  const handleBackToDepartments = () => {
    setSelectedDepartment('all');
    setPosProductView('departments');
    setSearchTerm('');
  };

  const openCustomerDisplay = () => {
    if (!settings?.merchant_id || !stationId) {
      alert('Cannot open customer display: missing merchant or station information');
      return;
    }
    
    // Create full URL with merchant and station parameters
    const baseUrl = window.location.origin;
    const cdPath = createPageUrl('CustomerDisplay');
    const fullUrl = `${baseUrl}${cdPath}?merchant_id=${settings.merchant_id}&station_id=${stationId}${isDemo ? '&demo_channel='+demoChannelId.current : ''}`;
    
    console.log('Opening Customer Display:', fullUrl);
    
    window.open(fullUrl, '_blank', 'width=1024,height=768,menubar=no,toolbar=no,location=no,status=no');
  };

  const openKitchenDisplay = () => {
    if (!isKitchenDisplayEnabled) { alert('Check Kitchen Display access on Motherboard and enable Kitchen Display System in Settings → General.'); return; }
    if (!settings?.merchant_id) {
      alert('Cannot open kitchen display: missing merchant information');
      return;
    }
    
    // Create full URL with merchant parameter
    const baseUrl = window.location.origin;
    const kdPath = createPageUrl('KitchenDisplay');
    const fullUrl = `${baseUrl}${kdPath}?merchant_id=${settings.merchant_id}`;
    
    console.log('Opening Kitchen Display:', fullUrl);
    
    window.open(fullUrl, '_blank', 'width=1280,height=1024,menubar=no,toolbar=no,location=no,status=no');
  };

  const handleClockOut = () => {
    if (confirm('Lock this terminal? The station stays signed in — another staff member can PIN in to continue.')) {
      lock();
      setViewMode('pos');
    }
  };

  // IMPROVED LOADING SCREEN
  if (isLoadingData) {
    return (
      <div className="flex items-center justify-center h-screen bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800">
        <div className="text-center">
          <div className="relative">
            <div className="animate-spin rounded-full h-16 w-16 border-b-4 border-blue-600 mx-auto mb-6"></div>
            <div className="absolute inset-0 rounded-full h-16 w-16 border-4 border-blue-200 mx-auto animate-pulse"></div>
          </div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">Loading POS System</h2>
          <p className="text-gray-500 dark:text-gray-400">Please wait while we set up your terminal...</p>
          <div className="mt-4 flex items-center justify-center gap-2">
            <div className="w-2 h-2 bg-blue-600 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></div>
            <div className="w-2 h-2 bg-blue-600 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></div>
            <div className="w-2 h-2 bg-blue-600 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></div>
          </div>
        </div>
      </div>
    );
  }

  // ERROR STATE - if critical data failed to load
  if (initError) {
    return (
      <div className="flex items-center justify-center h-screen bg-gradient-to-br from-red-50 to-red-100 dark:from-red-900 dark:to-red-800">
        <div className="text-center max-w-md p-8">
          <AlertCircle className="w-20 h-20 text-red-600 dark:text-red-400 mx-auto mb-4" />
          <h2 className="2xl font-bold text-gray-900 dark:text-white mb-2">Initialization Error</h2>
          <p className="text-gray-600 dark:text-gray-300 mb-6">
            {initError}
          </p>
          <div className="space-y-2">
            <Button
              onClick={() => window.location.reload()}
              className="w-full bg-red-600 hover:bg-red-700"
            >
              Retry
            </Button>
            {/* Removed the Logout button for preview mode */}
          </div>
        </div>
      </div>
    );
  }

  if (stationSetup) {
    return <main className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-2xl space-y-5">
        <a href="/SystemMenu" className="font-medium text-blue-800 underline">Back to System Menu</a>
        {stationSetup.owner ? <OwnerStationSetup merchant={stationSetup.stationSetup}/> :
          <p role="alert">Open your assigned station link. If you need a station or a PIN, contact the business owner.</p>}
      </div>
    </main>;
  }

  if (!settings || !stationId) {
    return (
      <div className="flex items-center justify-center h-screen bg-gradient-to-br from-red-50 to-red-100 dark:from-red-900 dark:to-red-800">
        <div className="text-center max-w-md p-8">
          <AlertCircle className="w-20 h-20 text-red-600 dark:text-red-400 mx-auto mb-4" />
          <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">Setup Required</h2>
          <p className="text-gray-600 dark:text-gray-300 mb-6">
            Open Point of Sale from your System Menu to finish setting up this station.
          </p>
          <Button
            onClick={() => window.location.href = createPageUrl('SystemMenu')}
            className="w-full"
          >
            Back to System Menu
          </Button>
        </div>
      </div>
    );
  }

  // Simplified viewMode for demo
  if (viewMode === 'online_orders') {
    return (
      <OnlineOrdersView
        isDemo={isDemo}
        orders={pendingOnlineOrders}
        onPlaceDemoOrder={isDemoSession ? async () => {
          try {
            const product = products.find(item => item.is_active !== false && Number(item.price) > 0);
            if (!product) throw new Error('Add a product or set up the demo menu first.');
            const price = Number(product.price);
            await openTILL.entities.OnlineOrder.create({
              merchant_id: settings.merchant_id, order_number: `DEMO-WEB-${Date.now()}`,
              customer_name: 'Demo Online Customer', fulfillment_type: 'pickup',
              items: [{ product_id: product.id, product_name: product.name, name: product.name,
                quantity: 1, unit_price: price, price, item_total: price }],
              subtotal: price, total: price, tax_amount: 0, status: 'pending', payment_method: 'online'
            });
            await loadPendingOnlineOrders();
          } catch (error) { alert(error.message); }
        } : null}
        onAccept={acceptOnlineOrder}
        onReject={rejectOnlineOrder}
        onBack={() => setViewMode('pos')}
      />
    );
  }

  if (viewMode === 'open_tickets') {
    return (
      <OpenTicketsView
        isDemo={isDemo}
        tickets={openTickets}
        onProcessPayment={processTicketPayment}
        onBack={() => setViewMode('pos')}
      />
    );
  }

  return (
    <div className="bg-gray-50 dark:bg-gray-900 min-h-screen">
      {stripeOrderData&&stripeOrderScope===`${settings?.merchant_id}:${stationId}`&&<Dialog open={stripePaymentOpen} onOpenChange={open=>{if(!open)closeStripePayment();}}><DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Credit / debit card</DialogTitle><DialogDescription>The customer pays on the connected Stripe reader. Closing this window does not cancel a payment.</DialogDescription></DialogHeader><StripeTerminalPayment key={`${settings?.merchant_id}:${stationId}`} staffProof={staffProof} merchantId={settings?.merchant_id} stationId={stationId} orderId={currentOrderId} orderData={stripeOrderData} onPrepared={handleStripePrepared} onPaid={handleStripePaid} onCancel={handleStripeCancelled}/></DialogContent></Dialog>}
      {stripePending&&!isDemo&&<div className="px-4 py-2"><Button variant="outline" onClick={()=>handleCardPayment(false)}>Resume pending Stripe reader payment</Button></div>}
      {paypalOrderData&&paypalOrderScope===`${settings?.merchant_id}:${stationId}`&&<Dialog open={paypalPaymentOpen} onOpenChange={open=>{if(!open)closePayPalPayment();}}><DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>PayPal payment</DialogTitle><DialogDescription>The customer completes payment on their phone. A receipt is created only after server verification.</DialogDescription></DialogHeader><PayPalCounterPayment key={`${settings?.merchant_id}:${stationId}`} staffProof={staffProof} merchantId={settings?.merchant_id} stationId={stationId} orderId={currentOrderId} orderData={paypalOrderData} onPrepared={prepared=>{if(paymentScopeRef.current!==paypalOrderScope)return;setCurrentOrderId(prepared.id);setOrder(prepared);setPayPalPending(true);}} onPaid={result=>{if(paymentScopeRef.current!==paypalOrderScope||!result?.paid||!result.order?.id)return;setLastReceipt(result.order.id);setPayPalPaymentOpen(false);setPayPalOrderData(null);setPayPalPending(false);setWaitingForCustomer(false);setCurrentOrderId(null);setOrder(null);setCart([]);setDiscountPercent(0);setSelectedCustomer(null);setTableNumber('');}} onClose={closePayPalPayment}/></DialogContent></Dialog>}
      {paypalPending&&!isDemo&&<div className="px-4 py-2"><Button variant="outline" onClick={handlePayPalPayment}>Resume pending PayPal payment</Button></div>}
      {solanaPayOrder && <Dialog open onOpenChange={open => { if (!open) setSolanaPayOrder(null); }}><DialogContent className="max-w-md max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Solana Pay</DialogTitle><DialogDescription>Payment is completed only after the server verifies the transaction.</DialogDescription></DialogHeader><SolanaPayScreen order={solanaPayOrder} settings={settings} onPaymentComplete={success => { if (success) setSolanaPayOrder(null); }}/></DialogContent></Dialog>}
      {isDemoSession && <div role="status" className="bg-purple-100 text-purple-900 p-3 text-center">
        Demo merchant session · Simulated in-person payments · No real payments or card entry · Orders appear in the demo kitchen and online order queues
      </div>}
      {lastReceipt && <a className="block px-4 py-2 underline" href={'/receipt/'+lastReceipt} target="_blank" rel="noopener noreferrer">View last receipt</a>}
      <POSToolbar
        stationName={stationName}
        cartCount={cart.length}
        isDemo={isDemo}
        activeStaff={activeStaff}
        isMultiLocation={isMultiLocation}
        locations={locations}
        activeLocationId={activeLocationId}
        onSwitchLocation={switchLocation}
        viewMode={viewMode}
        setViewMode={setViewMode}
        tablesOpen={tablesOpen}
        onToggleTables={next=>{
          if(!next){tableView.setOpen(false);return;}
          if(waitingForCustomer||hasPendingPayment())return;
          if(!isDemo&&!isDemoSession&&!isMerchantPreview&&(!requireStaff()||!staffProof)){lock();return;}
          tableView.setOpen(true);
        }}
        isKitchenDisplayEnabled={isKitchenDisplayEnabled}
        openTicketsCount={openTickets.length}
        onLoadOpenTickets={loadOpenTickets}
        pendingOnlineOrdersCount={pendingOnlineOrders.length}
        onLoadPendingOnlineOrders={loadPendingOnlineOrders}
        onOpenCustomerDisplay={openCustomerDisplay}
        onOpenKitchenDisplay={openKitchenDisplay}
        posProductView={posProductView}
        onBackToDepartments={handleBackToDepartments}
        customers={customers}
        selectedCustomer={selectedCustomer}
        onSelectCustomer={customer=>{if(!hasPendingPayment())setSelectedCustomer(customer);}}
        posMode={posMode}
        tableNumber={tableNumber}
        onTableNumberChange={value=>{if(!hasPendingPayment())setTableNumber(value);}}
        onOpenItemDialog={() => setIsOpenItemDialogOpen(true)}
        isCameraScannerEnabled={isCameraScannerEnabled}
        onOpenCameraScanner={() => setIsCameraScannerOpen(true)}
        onSendToKitchen={sendToKitchen}
        onLock={() => { lock(); setViewMode('pos'); }}
        onClockOut={handleClockOut}
      />

      <div className="flex flex-wrap gap-2 p-2"><Button variant="outline" onClick={()=>{if(requireStaff())setIndustryTool('fuel');}}>Gas station forecourt</Button><Button variant="outline" onClick={()=>{if(requireStaff())setIndustryTool('pizza');}}>Pizzeria setup</Button><a href="/IndustryDemo" target="_blank" rel="noopener noreferrer" className="text-sm underline self-center ml-2">Training preview</a></div>
      <Dialog open={!!industryTool} onOpenChange={open=>{if(!open)setIndustryTool(null);}}><DialogContent className="max-w-6xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{industryTool==='fuel'?'Gas station forecourt':'Pizzeria setup'}</DialogTitle><DialogDescription>Merchant-specific industry tools. Pump controls are simulator only.</DialogDescription></DialogHeader>{industryTool==='fuel'?<ForecourtPanel merchantId={settings?.merchant_id}/>:industryTool==='pizza'?<PizzaSetup merchantId={settings?.merchant_id} onUpdated={product=>setProducts(xs=>xs.map(p=>p.id===product.id?product:p))}/>:null}</DialogContent></Dialog>
      <Dialog open={!!pizzaProduct} onOpenChange={open=>{if(!open)setPizzaProduct(null);}}><DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Graphical pizza builder</DialogTitle><DialogDescription>Configure toppings and check the catalog price before adding.</DialogDescription></DialogHeader>{pizzaProduct&&<PizzaBuilder currency={merchantCurrency({settings})} key={pizzaProduct.id} product={pizzaProduct} onCancel={()=>setPizzaProduct(null)} onConfirm={async selection=>{const {data}=await openTILL.functions.invoke('quotePizza',{merchant_id:settings.merchant_id,product_id:pizzaProduct.id,selection});addToCart({...pizzaProduct,name:data.product_name,price:data.base_price},[data.modifier]);setPizzaProduct(null);}}/>}</DialogContent></Dialog>
      <WeightEntryDialog
        currency={merchantCurrency({settings})}
        product={weightProduct}
        open={Boolean(weightProduct)}
        onClose={() => setWeightProduct(null)}
        onConfirm={weight => addToCart(weightProduct, [], weight)}
        scaleSettings={settings?.hardware?.scale}
        scopeKey={`${settings?.merchant_id || ''}:${stationId || ''}:${activeStaff?.id || ''}`}
      />
      {tablesOpen?<POSTables key={[settings.merchant_id,stationId,activeLocationId,activeStaff?.id].join(':')}
        view={tableView} client={openTILL} merchantId={settings.merchant_id} stationId={stationId}
        locationId={activeLocationId} staffProof={staffProof} demo={isDemo||isDemoSession}
        preview={!!isMerchantPreview&&!isDemoSession&&!isDemo} tableNumber={tableNumber}
        onUse={number=>{
          if(waitingForCustomer||hasPendingPayment()||(!isDemoSession&&!requireStaff()))return;
          setTableNumber(number);tableView.setOpen(false);
        }}/>:
      <POSMainLayout
        currency={merchantCurrency({settings})}
        isMobile={isMobile}
        cart={cart}
        onUpdateQuantity={updateCartQuantity}
        onRemoveItem={removeFromCart}
        discountPercent={discountPercent}
        onDiscountChange={handleDiscountChange}
        totals={calculateTotals()}
        onCheckout={handleCheckout}
        onSendToKitchen={posMode === "restaurant" && isKitchenDisplayEnabled ? sendToKitchen : null}
        selectedCustomer={selectedCustomer}
        settings={settings}
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
        posProductView={posProductView}
        departments={departments}
        onSelectDepartment={(dept) => { setSelectedDepartment(dept); setPosProductView('products'); }}
        filteredProducts={filteredProducts}
        onAddToCart={addToCart}
        posMode={posMode}
      />}

      <POSDialogs
        isCameraScannerEnabled={isCameraScannerEnabled}
        isCameraScannerOpen={isCameraScannerOpen}
        onCloseCameraScanner={() => setIsCameraScannerOpen(false)}
        onScan={handleBarcodeScanned}
        productNotFoundDialog={productNotFoundDialog}
        setProductNotFoundDialog={setProductNotFoundDialog}
        onCreateProduct={handleCreateProduct}
        merchantId={settings?.merchant_id}
        departments={departments}
        showPaymentChoice={showPaymentChoice}
        onClosePaymentChoice={() => { setShowPaymentChoice(false); setWaitingForCustomer(false); setCustomerSelectedMethod(null); }}
        onCashSelected={handleCashPayment}
        onEbtSelected={handleEbtPayment}
        onCustomerTerminalSelected={handleCustomerTerminal}
        onWalletSelected={()=>handleCardPayment(false)}
        onSolanaSelected={handleSolanaPayment}
        onPayPalSelected={handlePayPalPayment}
        order={order}
        waitingForCustomer={waitingForCustomer}
        customerSelectedMethod={customerSelectedMethod}
        showPayment={showPayment}
        onClosePayment={() => setShowPayment(false)}
        totals={calculateTotals()}
        onProcessPayment={processOrder}
        onCardSelected={()=>handleCardPayment(false)}
        onStartInteractivePayment={settings?.merchant_id !== 'demo' ? startInteractivePaymentFlow : null}
        customer={selectedCustomer}
        settings={settings}
        cart={cart}
        posMode={posMode}
        tableNumber={tableNumber}
        stationId={stationId}
        stationName={stationName}
        isAgeVerificationOpen={isAgeVerificationOpen}
        onCloseAgeVerification={() => { setIsAgeVerificationOpen(false); setAgeVerificationData(null); }}
        onAgeVerified={handleAgeVerified}
        restrictedItems={checkAgeRestrictedItems()}
        isOpenItemDialogOpen={isOpenItemDialogOpen}
        onCloseOpenItemDialog={() => setIsOpenItemDialogOpen(false)}
        onAddItem={addToCart}
        isDemo={isDemo}
        isLocked={isLocked && !isMerchantPreview}
        onUnlockStaff={setStaff}
      />
    </div>
  );
}
