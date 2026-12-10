import useMerchantPayments from '@/hooks/useMerchantPayments';
import DemoCustomerDisplay from './DemoCustomerDisplay';
import DisplayPairing from '@/components/DisplayPairing';
import usePairedDisplayPreferences from '@/hooks/usePairedDisplayPreferences';
import { useState, useEffect, useRef } from 'react';
import { openTILL } from '@/api/openTILLClient';
import WelcomeScreen from '../components/customer-display/WelcomeScreen';
import TipScreen from '../components/customer-display/TipScreen';
import SolanaPayScreen from '../components/customer-display/SolanaPayScreen';
import TransactionStatusScreen from '../components/customer-display/TransactionStatusScreen';
import ApprovalScreen from '../components/customer-display/ApprovalScreen';
import CardPaymentStatusScreen from '../components/customer-display/CardPaymentStatusScreen';
import PaymentMethodSelectionScreen from '../components/customer-display/PaymentMethodSelectionScreen';
import EBTPaymentScreen from '../components/customer-display/EBTPaymentScreen';
import ReceiptScreen from '../components/customer-display/ReceiptScreen';

const pairingRequired = import.meta.env.VITE_CHIPS_REQUIRE_CUSTOMER_PAIRING === 'true';

export default function CustomerDisplayPage() {
  const params = new URLSearchParams(window.location.search);
  if(params.get('merchant_id') === 'demo') return <DemoCustomerDisplay channelId={params.get('demo_channel')}/>;
  return <MerchantCustomerDisplay/>;
}
function MerchantCustomerDisplay() {
  const [currentOrder, setCurrentOrder] = useState(null);
  const [merchant, setMerchant] = useState(null);
  const {cardsAvailable, ebtAvailable, solanaPayAvailable} = useMerchantPayments(merchant?.id, {inPerson:true});
  const [currentScreen, setCurrentScreen] = useState('welcome');
  const [sessionId, setSessionId] = useState(null);
  const [error, setError] = useState(null);
  const [stationId, setStationId] = useState(null); // Added stationId state
  const [stationInfo, setStationInfo] = useState(null);
  const [connection, setConnection] = useState(navigator.onLine ? 'connecting' : 'offline');
  const [lastConnected, setLastConnected] = useState(null);
  const pollingBusy = useRef(false);
  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    const onOnline = () => setConnection('connecting');
    const onOffline = () => setConnection('offline');
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const ticker = window.setInterval(() => setClock(Date.now()), 1000);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.clearInterval(ticker);
    };
  }, []);

  // Session-scoped token is never read from URL parameters. Validate its scope
  // against the merchant and station resolved by the display before use.
  const [pairing, setPairing] = useState(() => {
    try { return JSON.parse(window.sessionStorage.getItem('opentill_display_pairing') || 'null'); }
    catch { return null; }
  });
  useEffect(() => {
    const update = event => setPairing(event.detail);
    window.addEventListener('opentill-display-paired', update);
    return () => window.removeEventListener('opentill-display-paired', update);
  }, []);
  // Renew ahead of expiration. Never retry a rejected token as a legacy session.
  // A lost network connection keeps the current token until its original expiry;
  // the next successful check can rotate it before that deadline.
  useEffect(() => {
    if (!pairing || pairing.device_type !== 'customer_display' ||
        !pairing.pairing_id || !pairing.device_token) return;
    let cancelled = false;
    let inFlight = false;
    const invalidate = message => {
      if (cancelled) return;
      window.sessionStorage.removeItem('opentill_display_pairing');
      setPairing(null);
      setMerchant(null);
      setStationId(null);
      setCurrentOrder(null);
      setCurrentScreen('welcome');
      setConnection('pairing-required');
      setError(message);
    };
    const renew = async () => {
      if (cancelled || inFlight) return;
      const remaining = Date.parse(pairing.expires_at) - Date.now();
      if (!Number.isFinite(remaining) || remaining <= 0) {
        invalidate('Device session expired. Re-pair this display.');
        return;
      }
      if (remaining > 30 * 60 * 1000) return;
      inFlight = true;
      try {
        const response = await fetch('/api/functions/renewDevicePairing', {
          method: 'POST', credentials: 'omit', cache: 'no-store',
          headers: {'Content-Type':'application/json', 'x-device-token':pairing.device_token},
          body: JSON.stringify({pairing_id:pairing.pairing_id})
        });
        if (response.status === 401 || response.status === 403) {
          invalidate('Device session revoked or expired. Re-pair this display.');
          return;
        }
        if (!response.ok) throw new Error(`Renewal failed (${response.status})`);
        const result = await response.json();
        if (cancelled) return;
        if (result.pairing_id !== pairing.pairing_id ||
            result.device_type !== 'customer_display' ||
            !/^[a-f0-9]{64}$/.test(result.device_token || '') ||
            Date.parse(result.expires_at) <= Date.now())
          throw new Error('Invalid renewal response');
        const updated = {...pairing,device_token:result.device_token,
          expires_at:result.expires_at};
        window.sessionStorage.setItem('opentill_display_pairing',JSON.stringify(updated));
        setPairing(updated);
      } catch (err) {
        // Transient failures are retried while the original session is valid.
        // No legacy fallback or automatic extension is permitted.
        if (!cancelled && Date.parse(pairing.expires_at) <= Date.now())
          invalidate('Device session expired. Re-pair this display.');
      } finally { inFlight = false; }
    };
    renew();
    const timer = window.setInterval(renew,60 * 1000);
    const onVisible = () => { if (document.visibilityState === 'visible') renew(); };
    document.addEventListener('visibilitychange',onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',onVisible);
    };
  }, [pairing]);

  const pairingValid = !!(pairing && merchant && stationId &&
    pairing.device_type === 'customer_display' &&
    String(pairing.merchant_id) === String(merchant.id) &&
    String(pairing.station_id) === String(stationId) &&
    Date.parse(pairing.expires_at) > clock);
  const {preferences: pairedPreferences, error: pairingConfigError} =
    usePairedDisplayPreferences(pairingValid ? pairing.pairing_id : null,
      pairingValid ? pairing.device_token : null);

  // Keep paired credentials current inside the long-lived polling closure.
  const pairingRef = useRef(null);
  pairingRef.current = pairingValid ? pairing : null;

  const displayRequest = async (name, payload) => {
    if (merchant?.settings?.demo_session === true) return openTILL.functions.invoke(name, payload);
    const paired = pairingRef.current;
    if (paired && Date.parse(paired.expires_at) <= Date.now()) {
      throw new Error('Device pairing expired. Re-pair this display.');
    }
    if (!paired) {
      if (pairingRequired) throw new Error('Customer Display must be paired before requesting orders');
      return openTILL.functions.invoke(name, payload);
    }
    const response = await fetch(`/api/functions/${name}`, {
      method: 'POST', credentials: 'omit', cache: 'no-store',
      headers: {'Content-Type': 'application/json', 'x-device-token': paired.device_token},
      body: JSON.stringify({...payload, pairing_id: paired.pairing_id})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        const latest = pairingRef.current;
        if (latest?.device_token === paired.device_token) {
          window.sessionStorage.removeItem('opentill_display_pairing');
          pairingRef.current = null;
          setPairing(null);
          setMerchant(null);
          setStationId(null);
          setCurrentOrder(null);
          setCurrentScreen('welcome');
          setConnection('pairing-required');
          setError('Device authorization rejected. Re-pair this display.');
        }
      }
      throw new Error(data.error || `Display request failed (${response.status})`);
    }
    return {data};
  };

  // Refs mirror state so the steady polling interval can read the latest
  // values without tearing down/restarting on every change. This keeps a
  // consistent ~700ms cadence so POS updates appear on screen quickly.
  const currentOrderRef = useRef(null);
  const currentScreenRef = useRef('welcome');

  useEffect(() => { currentOrderRef.current = currentOrder; }, [currentOrder]);
  useEffect(() => { currentScreenRef.current = currentScreen; }, [currentScreen]);

  useEffect(() => {
    initializeDisplay();
    const onBootstrap = () => initializeDisplay();
    window.addEventListener('opentill-display-bootstrap', onBootstrap);
    return () => {
      window.removeEventListener('opentill-display-bootstrap', onBootstrap);
      // Cleanup: disconnect session when component unmounts
      if (sessionId) {
        disconnectSession();
      }
    };
  }, []);

  useEffect(() => {
    if (merchant) {
      console.log('CustomerDisplay: Starting polling with merchant:', merchant.business_name);
      // Steady 700ms cadence. The interval is NOT reset on state changes;
      // pollForOrder reads the latest state from refs, so POS updates reach
      // the display within ~700ms instead of waiting up to 1.5s + jitter.
      const interval = setInterval(() => {
        if (!pollingBusy.current && navigator.onLine && document.visibilityState === 'visible') {
          pollingBusy.current = true;
          pollForOrder().finally(() => { pollingBusy.current = false; });
        }
      }, 1000);

      return () => clearInterval(interval);
    }
  }, [merchant, stationId, sessionId]);

  const initializeDisplay = async () => {
    try {
      setError(null);
      console.log('CustomerDisplay: Initializing...');

      // Get merchant_id from URL params first (public access)
      const urlParams = new URLSearchParams(window.location.search);
      const merchantIdFromUrl = urlParams.get('merchant_id');
      const stationIdFromUrl = urlParams.get('station_id');
      
      // URL identity is ignored entirely when secure bootstrap is required.

      let merchantId = pairingRequired ? null : merchantIdFromUrl;
      let resolvedStationId = pairingRequired ? null : stationIdFromUrl;
      let userId = null;
      const signedUser = await openTILL.auth.me().catch(() => null);
      let authenticatedDemo = signedUser?.demo_session === true;
      if(!authenticatedDemo && !signedUser?.is_impersonating && signedUser?.merchant_id){
        const own=await openTILL.functions.invoke('getPublicMerchant',{merchant_id:signedUser.merchant_id});
        authenticatedDemo=own.data?.merchant?.settings?.demo_session===true;
      }
      if (authenticatedDemo) {
        merchantId = signedUser.merchant_id;
        resolvedStationId = stationIdFromUrl;
        userId = signedUser.id;
        // A signed demo administrator uses their merchant session rather than
        // stale device credentials left in the tab from a previous pairing.
        setPairing(null);
      }
      // Paired identity is authoritative and cannot be overridden by URL parameters.
      let savedPairing = null;
      try { savedPairing = JSON.parse(window.sessionStorage.getItem('opentill_display_pairing') || 'null'); }
      catch { window.sessionStorage.removeItem('opentill_display_pairing'); }
      if (savedPairing && !authenticatedDemo) {
        if (!savedPairing.pairing_id || !savedPairing.device_token) {
          window.sessionStorage.removeItem('opentill_display_pairing');
          setPairing(null);
          setConnection('pairing-required');
          setError('Stored device pairing is invalid. Re-pair this display.');
          return;
        }
        const response = await fetch(`/api/functions/pairedDisplayIdentity?pairing_id=${encodeURIComponent(savedPairing.pairing_id)}`, {
          headers: {'x-device-token': savedPairing.device_token}, credentials:'omit', cache:'no-store'
        });
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) {
            // Do not erase a token rotated by another request while bootstrap ran.
            const latest = JSON.parse(window.sessionStorage.getItem('opentill_display_pairing') || 'null');
            if (latest?.device_token === savedPairing.device_token) {
              window.sessionStorage.removeItem('opentill_display_pairing');
              setPairing(null);
              setConnection('pairing-required');
            }
            setError('Device pairing expired or revoked. Re-pair this display.');
          } else {
            setConnection('offline');
            setError('Unable to verify device pairing. Check connection and retry.');
          }
          return;
        }
        const identity = await response.json();
        if (identity.device_type !== 'customer_display' || !identity.merchant_id || !identity.station_id) {
          setError('Pairing identity is not a Customer Display. Re-pair this display.');
          return;
        }
        merchantId = identity.merchant_id;
        resolvedStationId = identity.station_id;
      }
      // Legacy unpaired setup remains available pending authenticated bootstrap rollout.
      if (pairingRequired && !savedPairing && !authenticatedDemo) {
        setError('Pair this Customer Display using a code from your POS administrator.');
        return;
      }
      if (!merchantId) {
        let user = null;
        const pinUserJSON = localStorage.getItem('pinLoggedInUser');
        
        if (pinUserJSON) {
          try {
            user = JSON.parse(pinUserJSON);
            console.log('CustomerDisplay: Using pinLoggedInUser:', user.email);
          } catch (e) {
            console.error('Error parsing pinLoggedInUser:', e);
          }
        }

        if (!user) {
          try {
            user = await openTILL.auth.me();
            console.log('CustomerDisplay: Using authenticated user:', user?.email);
          } catch (e) {
            console.error('CustomerDisplay: No authenticated user');
            setError('Please log in to use customer display');
            return;
          }
        }

        if (!user?.merchant_id) {
          setError('No merchant associated with user');
          return;
        }
        
        merchantId = user.merchant_id;
        userId = user.id;
      }

      // Load merchant data via public endpoint (display links may be unauthenticated)
      const merchantResp = await openTILL.functions.invoke('getPublicMerchant', { merchant_id: merchantId });
      if (!merchantResp.data?.success || !merchantResp.data?.merchant) {
        setError(merchantResp.data?.error || 'Merchant not found. Please check your configuration.');
        return;
      }
      const merchantData = merchantResp.data.merchant;
      console.log('CustomerDisplay: Loaded merchant:', merchantData.business_name);
      setMerchant(merchantData);

      if (resolvedStationId) {
        setStationId(resolvedStationId);
        console.log('CustomerDisplay: Station selected');
        try {
          const stations = await openTILL.entities.Station.filter({ merchant_id: merchantId, station_id: resolvedStationId });
          if (stations && stations.length > 0) setStationInfo(stations[0]);
        } catch (e) {
          console.warn('CustomerDisplay: Could not load station info', e);
        }
      }

      // Register device session
      try {
        const result = await openTILL.functions.invoke('registerDeviceSession', {
          merchant_id: merchantId,
          device_name: 'Customer Display',
          device_type: 'customer_display',
          station_id: resolvedStationId || null,
          station_name: null,
          user_id: userId || null,
          user_name: userId ? 'Customer Display' : null
        });

        if (result.data?.session_id) {
          setSessionId(result.data.session_id);
          console.log('CustomerDisplay: Device session registered:', result.data.session_id);
          
          // Start heartbeat
          startHeartbeat(result.data.session_id);
        }
      } catch (sessionError) {
        console.warn('CustomerDisplay: Could not register session:', sessionError);
        // Don't block display if session registration fails
      }

    } catch (error) {
      console.error('CustomerDisplay: Initialization error:', error);
      setError('Failed to initialize customer display: ' + error.message);
    }
  };

  const startHeartbeat = (sid) => {
    const heartbeatInterval = setInterval(async () => {
      try {
        await openTILL.functions.invoke('updateDeviceHeartbeat', {
          session_id: sid,
          active_order_id: currentOrder?.id || null,
          active_order_number: currentOrder?.order_number || null
        });
      } catch (err) {
        console.warn('CustomerDisplay: Heartbeat failed:', err);
      }
    }, 10000); // Every 10 seconds

    // Store interval ID to clear on unmount
    window.customerDisplayHeartbeat = heartbeatInterval;
  };

  const disconnectSession = async () => {
    if (window.customerDisplayHeartbeat) {
      clearInterval(window.customerDisplayHeartbeat);
    }

    if (sessionId) {
      try {
        await openTILL.functions.invoke('disconnectDeviceSession', {
          session_id: sessionId
        });
        console.log('CustomerDisplay: Session disconnected');
      } catch (err) {
        console.warn('CustomerDisplay: Error disconnecting session:', err);
      }
    }
  };

  const pollForOrder = async () => {
    try {
      if (pairingRequired && !pairingRef.current && merchant?.settings?.demo_session !== true) return;
      if (!merchant?.id) {
        console.log('CustomerDisplay: No merchant ID for polling');
        return;
      }

      // Use the stationId state for filtering
      const targetStationId = stationId;
      // Read latest state from refs so this closure (captured once by the
      // steady interval) always sees current values without restarting.
      const activeOrder = currentOrderRef.current;
      const activeScreen = currentScreenRef.current;

      console.log('CustomerDisplay: Polling for orders...', {
        merchantId: merchant.id,
        stationId: targetStationId,
        currentScreen: activeScreen,
        hasCurrentOrder: !!activeOrder
      });

      // --- Part 1: Find new orders that need to be displayed (if no order is currently active) ---
      if (!activeOrder) {
        const pendingResp = await displayRequest('getDisplayOrders', {
          merchant_id: merchant.id,
          session_id: sessionId,
          station_id: targetStationId || null,
          mode: 'customer'
        });

        setConnection('connected');
        setLastConnected(Date.now());
        if (pendingResp.data?.success && pendingResp.data.pendingOrder) {
          const order = pendingResp.data.pendingOrder;
          console.log('CustomerDisplay: Found new order:', {
            orderNumber: order.order_number,
            status: order.status,
            total: order.total
          });

          setCurrentOrder(order);

          // Mark as sent to display
          await displayRequest('updateDisplayOrder', {
            order_id: order.id,
            merchant_id: merchant.id,
            session_id: sessionId,
            action: 'mark_sent'
          });

          if (order.status === 'approval') {
            setCurrentScreen('approval');
          } else if (order.status === 'tip_selection') {
            setCurrentScreen('tip');
          } else if (order.status === 'ready_for_payment') {
            setCurrentScreen('payment_method');
          } else {
            setCurrentScreen('approval');
          }
        }
      }

      // --- Part 2: If we have a current order, check for status updates ---
      if (activeOrder?.id) {
        try {
          const statusResp = await displayRequest('getDisplayOrders', {
            merchant_id: merchant.id,
            session_id: sessionId,
            mode: 'customer',
            station_id: targetStationId || null,
            current_order_id: activeOrder.id
          });
          setConnection('connected');
          setLastConnected(Date.now());
          if (!statusResp.data?.success || !statusResp.data.currentOrder) {
            console.log('CustomerDisplay: Current order not found, returning to welcome.');
            returnToWelcome();
            return;
          }
          const updatedOrder = statusResp.data.currentOrder;
          
          console.log('CustomerDisplay: Status check:', {
            orderNumber: updatedOrder.order_number,
            oldStatus: activeOrder.status,
            newStatus: updatedOrder.status,
            oldTip: activeOrder.tip_amount,
            newTip: updatedOrder.tip_amount,
            currentScreen: activeScreen
          });

          // Check if order has been updated — refresh on ANY meaningful change so
          // the display always reflects the cart the cashier is ringing up (items
          // and total), not just status/tip/payment transitions. This keeps the
          // pushed ticket in sync instead of freezing on the first preview snapshot.
          const statusChanged = updatedOrder.status !== activeOrder.status;
          const tipChanged = updatedOrder.tip_amount !== activeOrder.tip_amount;
          const paymentMethodChanged = updatedOrder.payment_method !== activeOrder.payment_method;
          const totalChanged = updatedOrder.total !== activeOrder.total;
          const currencyChanged = updatedOrder.currency !== activeOrder.currency;
          const itemsChanged = JSON.stringify(updatedOrder.items || []) !== JSON.stringify(activeOrder.items || []);

          if (statusChanged || tipChanged || paymentMethodChanged || totalChanged || currencyChanged || itemsChanged) {
            console.log('CustomerDisplay: Order updated, refreshing');
            setCurrentOrder(updatedOrder); // Update local order state immediately

            // Handle status transitions (only when the status itself changed)
            if (statusChanged) {
              if (updatedOrder.status === 'tip_selection') {
                console.log('CustomerDisplay: → Tip screen');
                setCurrentScreen('tip');
              } 
              else if (updatedOrder.status === 'ready_for_payment') {
                console.log('CustomerDisplay: → Payment method screen');
                setCurrentScreen('payment_method');
              } 
              else if (updatedOrder.status === 'payment_in_progress') {
                console.log('CustomerDisplay: → Payment processing, method:', updatedOrder.payment_method);
                
                if (updatedOrder.payment_method === 'solana_pay' || updatedOrder.payment_method === 'chain_link') {
                  setCurrentScreen('solana_pay');
                } else if (['card','paypal','moonpay_commerce'].includes(updatedOrder.payment_method)) {
                  setCurrentScreen('card_payment');
                } else if (updatedOrder.payment_method === 'ebt') {
                  setCurrentScreen('ebt_payment');
                }
              } 
              else if (updatedOrder.status === 'completed' || (updatedOrder.status === 'pending' && updatedOrder.payment_method && updatedOrder.payment_method !== 'pending')) {
                console.log('CustomerDisplay: → Success screen');
                setCurrentScreen('success');
                setTimeout(() => setCurrentScreen('receipt'), 5000);
              }
              else if (updatedOrder.status === 'cancelled') {
                console.log('CustomerDisplay: Order cancelled');
                returnToWelcome();
              }
            }
          }
        } catch (orderError) {
          setConnection(navigator.onLine ? 'reconnecting' : 'offline');
          console.error('CustomerDisplay: Error fetching current order:', orderError);
        }
      } else if (!activeOrder && activeScreen !== 'welcome') {
        // If no current order is active and we're not on the welcome screen,
        // it means the previous order was completed/cancelled and we need to reset.
        // Special case: don't interrupt SolanaPayScreen if it's processing
        if (activeScreen !== 'solana_pay') {
             console.log('CustomerDisplay: No active order, returning to welcome from non-solana screen.');
             returnToWelcome();
        }
      }

    } catch (error) {
      setConnection(navigator.onLine ? 'reconnecting' : 'offline');
      console.error('CustomerDisplay: Polling error:', error);
    }
  };

  const handleTipSelected = async (tipAmount) => {
    if (!currentOrder) return;

    try {
      console.log('CustomerDisplay: Tip selected:', tipAmount);
      
      // Update order with tip (server recomputes the total)
      await displayRequest('updateDisplayOrder', {
        order_id: currentOrder.id,
        merchant_id: merchant.id,
        session_id: sessionId,
        action: 'set_tip',
        tip_amount: tipAmount
      });

      // No need to setCurrentOrder or setCurrentScreen here, polling will pick it up
    } catch (error) {
      console.error('CustomerDisplay: Error updating tip:', error);
      throw error;
    }
  };

  const handlePaymentMethodSelected = async (method) => {
    if (!['card', 'ebt', 'solana_pay'].includes(method)) throw new Error('Only in-person payment methods are available on the customer display.');
    if ((method === 'card' && !cardsAvailable) || (method === 'ebt' && !ebtAvailable) || (method === 'solana_pay' && !solanaPayAvailable)) throw new Error('This payment method is coming soon.');
    if (!currentOrder) return;

    try {
      console.log('CustomerDisplay: Payment method selected:', method);

      await displayRequest('updateDisplayOrder', {
        order_id: currentOrder.id,
        merchant_id: merchant.id,
        session_id: sessionId,
        action: 'set_payment_method',
        payment_method: method
      });

      // No need to setCurrentOrder or setCurrentScreen here, polling will pick it up
    } catch (error) {
      console.error('CustomerDisplay: Error selecting payment method:', error);
      throw error;
    }
  };

  const handlePaymentComplete = async (success, details = {}) => {
    console.log('CustomerDisplay: Payment complete callback received:', success, details);
    
    if (success && ['solana_pay','paypal','moonpay_commerce'].includes(details.payment_method)) return; // Server verification and display polling own completion.
    if (success) {
      // Update order status to completed
      if (currentOrder?.id) {
        try {
          await displayRequest('updateDisplayOrder', {
            order_id: currentOrder.id,
            merchant_id: merchant.id,
            session_id: sessionId,
            action: 'complete',
            payment_details: details
          });
          // Polling will eventually catch the 'completed' status and transition
        } catch (err) {
          console.error('CustomerDisplay: Error updating order to completed:', err);
          // The scoped status poll is authoritative.
          return;
        }
      }
    } else {
      setCurrentScreen('error');
      setTimeout(() => {
        // Return to payment method selection to retry, or approval if it was cash initially
        if (currentOrder?.payment_method === 'cash') {
          setCurrentScreen('approval'); // If cash failed (e.g. staff cancelled), back to approval
        } else {
          setCurrentScreen('payment_method'); // For other payment types, retry payment method selection
        }
      }, 5000);
    }
  };

  const returnToWelcome = () => {
    console.log('CustomerDisplay: Returning to welcome screen');
    setCurrentOrder(null);
    setCurrentScreen('welcome');
  };

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-red-900 to-red-700 p-8">
        <div className="bg-white rounded-2xl p-8 max-w-md text-center">
          <h2 className="text-2xl font-bold text-red-600 mb-4">Display Error</h2>
          <p className="text-gray-700 mb-4">{error}</p>
          {pairingRequired && <DisplayPairing bootstrap deviceType="customer_display" />}
          <button
            onClick={initializeDisplay}
            className="mt-4 px-6 py-2 bg-red-600 text-white rounded-md hover:bg-red-700 font-semibold"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!merchant) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-900 to-purple-900">
        <div className="text-white text-center">
          <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-white mx-auto mb-4"></div>
          <p className="text-xl">Initializing Customer Display...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative">
      {merchant.settings?.demo_session === true && <div role="status"
        className="fixed top-2 right-2 z-50 rounded bg-purple-900 px-3 py-2 text-white text-sm">
        Demo checkout · No funds will move
      </div>}
      {!pairingRequired && <DisplayPairing merchantId={merchant?.id} stationId={stationId} deviceType="customer_display" />}
      <div role="status" aria-live="polite" className="fixed bottom-2 right-2 z-50 rounded bg-black/80 text-white text-xs px-3 py-2">
        {connection === 'connected' ? '● Connected' :
          connection === 'offline' ? '● Offline: waiting for network' :
          connection === 'pairing-required' ? '● Re-pair required' :
          connection === 'reconnecting' ? '● Reconnecting…' : '● Connecting…'}
        {lastConnected && connection !== 'connected' && <span className="ml-2">Last online: {new Date(lastConnected).toLocaleTimeString()}</span>}
        {(connection === 'reconnecting' || connection === 'offline') &&
          <button type="button" className="ml-3 underline" onClick={() => { setConnection('connecting'); initializeDisplay(); }}>Retry connection</button>}
      </div>
      {pairingValid && pairedPreferences && <div role="status" className="fixed bottom-2 left-2 z-40 bg-black/70 text-white text-xs px-3 py-1 rounded">
        {pairedPreferences.display_name || 'Customer Display'} · Paired preferences loaded
      </div>}
      {pairingValid && pairingConfigError && <div role="alert" className="fixed bottom-2 left-2 z-40 bg-red-900 text-white text-xs px-3 py-1 rounded">Paired preferences unavailable</div>}
      {stationInfo && (
        <div className="fixed top-2 left-2 z-50 bg-black/60 text-white text-xs px-3 py-1 rounded-full">
          {stationInfo.name} · {stationInfo.layout_type}
        </div>
      )}
      {/* Debug info */}
      {window.location.hostname === 'localhost' && (
        <div className="fixed top-2 right-2 bg-black/70 text-white text-xs p-2 rounded z-50 max-w-xs">
          <div>Screen: {currentScreen}</div>
          <div>Order: {currentOrder?.order_number || 'None'}</div>
          <div>Status: {currentOrder?.status || 'N/A'}</div>
          <div>Tip: ${currentOrder?.tip_amount?.toFixed(2) || '0.00'}</div>
          <div>Merchant: {merchant?.business_name}</div>
          <div>Station ID: {stationId || 'N/A'}</div>
        </div>
      )}

      {currentScreen === 'welcome' && (
        <WelcomeScreen
          merchantName={(pairingValid && pairedPreferences?.display_name) || merchant.business_name || merchant.display_name}
          order={null}
          settings={merchant.settings}
        />
      )}

      {currentScreen === 'approval' && currentOrder && (
        <ApprovalScreen
          order={currentOrder}
          settings={merchant.settings}
          onApprove={async () => {
            // Only update backend, polling will handle screen transition
            console.log('CustomerDisplay: Order approved, updating status to tip_selection');
            await displayRequest('updateDisplayOrder', {
              order_id: currentOrder.id,
              merchant_id: merchant.id,
              session_id: sessionId,
              action: 'approve'
            });
          }}
        />
      )}

      {currentScreen === 'tip' && currentOrder && (
        <TipScreen
          order={currentOrder}
          settings={merchant.settings}
          onTipSelected={handleTipSelected}
        />
      )}

      {currentScreen === 'payment_method' && currentOrder && (
        <PaymentMethodSelectionScreen
          order={currentOrder}
          settings={merchant.settings}
          onMethodSelected={handlePaymentMethodSelected}
        />
      )}

      {currentScreen === 'solana_pay' && currentOrder && (
        <SolanaPayScreen
          order={currentOrder}
          settings={merchant.settings}
          merchant={merchant}
          onPaymentComplete={handlePaymentComplete}
        />
      )}

      {currentScreen === 'card_payment' && currentOrder && (
        <CardPaymentStatusScreen
          order={currentOrder}
          settings={merchant.settings}
          onComplete={handlePaymentComplete}
          onSimulatePayment={currentOrder.is_demo === true && currentOrder.payment_details?.provider !== 'north_sandbox'
            ? async () => {
              await displayRequest('updateDisplayOrder', {
                order_id: currentOrder.id, merchant_id: merchant.id, action: 'complete'
              });
            } : null}
        />
      )}

      {currentScreen === 'ebt_payment' && currentOrder && (
        <EBTPaymentScreen
          order={currentOrder}
          settings={merchant.settings}
          onComplete={handlePaymentComplete}
        />
      )}

      {currentScreen === 'success' && currentOrder && (
        <TransactionStatusScreen
          success={true}
          order={currentOrder}
          settings={merchant.settings}
        />
      )}

      {currentScreen === 'receipt' && currentOrder && (
        <ReceiptScreen
          order={currentOrder}
          merchant={merchant}
          onReturnToIdle={returnToWelcome}
        />
      )}

      {currentScreen === 'error' && (
        <TransactionStatusScreen
          success={false}
          order={currentOrder} // Pass currentOrder to display context even on error
          settings={merchant.settings}
          errorMessage="Payment failed. Please try again."
        />
      )}
    </div>
  );
}

