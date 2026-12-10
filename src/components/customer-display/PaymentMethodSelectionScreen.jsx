import useMerchantPayments from '@/hooks/useMerchantPayments';
import {formatMoney,orderCurrency} from '../../../shared/currency.js';
import { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { buildPricing, FUNDING } from '@/lib/pricing';
// Removed: Card, Button components as per new design
import { CreditCard, Banknote, Loader2, AlertCircle, Wallet } from 'lucide-react'; // Removed Coins icon, replaced by img
import OpenTILLPaymentsLogo from '@/components/payment/OpenTILLPaymentsLogo';

export default function PaymentMethodSelectionScreen({ order, settings, onMethodSelected, onPaymentMethodSelected }) {
  const currency=orderCurrency(order);
  const money=value=>formatMoney(value,currency,{showCode:true});
  const {cardsAvailable, ebtAvailable, solanaPayAvailable} = useMerchantPayments(settings?.merchant_id || order?.merchant_id, {inPerson:true});
  // Support both prop names
  const handleMethodSelected = onMethodSelected || onPaymentMethodSelected;
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState(null);
  const [rule, setRule] = useState(null);

  // Load the applicable compliance rule; fail closed until an approved one is found.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const region = settings?.pricing_and_surcharge?.region || 'US';
        const rules = await openTILL.entities.ComplianceRule.filter({ jurisdiction_country: region, status: 'active' });
        if (cancelled) return;
        const now = Date.now();
        const valid = (rules || []).filter(r =>
          r.legal_review_status === 'approved' &&
          (!r.effective_date || new Date(r.effective_date).getTime() <= now) &&
          (!r.expiration_date || new Date(r.expiration_date).getTime() >= now)
        );
        valid.sort((a, b) => (a.maximum_state_pct ?? Infinity) - (b.maximum_state_pct ?? Infinity));
        setRule(valid[0] || null);
      } catch (e) {
        setRule(null);
      }
    })();
    return () => { cancelled = true; };
  }, [settings?.pricing_and_surcharge?.region]);

  // Dual pricing / surcharge settings — computed via the integer-cents fee engine.
  const pricingSettings = settings?.pricing_and_surcharge || {};
  const program = !pricingSettings.enable_dual_pricing
    ? 'standard'
    : (pricingSettings.pricing_mode === 'cash_discount' ? 'dual_pricing' : 'surcharge');

  // Reconstruct the cash base from the order (subtotal after discount + tax).
  // The engine grosses up this full cash base so the merchant nets exactly the
  // cash price on a card transaction — the fee on the tax portion is recovered,
  // not absorbed.
  const taxable = Math.max(0, (order?.subtotal || 0) - (order?.discount_amount || 0));
  const taxAmt = order?.tax_amount || 0;

  // Funding type is unknown until the processor confirms a card, so a credit-card
  // surcharge program fails closed here (no adjustment). Dual pricing discloses
  // the card price up front and applies to all cards.
  const pricing = buildPricing({
    settings,
    rule,
    cardFundingType: FUNDING.UNKNOWN,
    subtotalDollars: taxable,
    taxDollars: taxAmt,
    tipDollars: 0,
  });
  const cashPrice = parseFloat(pricing.cashTotal);
  const cardPrice = parseFloat(pricing.cardTotal);
  const showDualPrices = cardsAvailable && program === 'dual_pricing' && pricing.allowed && cardPrice > cashPrice;
  const isSurchargeProgram = cardsAvailable && program === 'surcharge';

  // Check which payment methods are available
  const isSolanaPayEnabled = currency==='USD' && solanaPayAvailable && settings?.solana_pay?.enabled && 
                              settings?.solana_pay?.wallet_address;
  
  const isCardEnabled = cardsAvailable;
  const isEbtEnabled = currency==='USD' && ebtAvailable && settings?.payment_gateways?.ebt?.enabled;
  
  // Check if there are EBT-eligible items in the order
  const hasEbtItems = order?.items?.some(item => item.ebt_eligible);
  const ebtEligibleTotal = order?.items?.reduce((sum, item) => {
    if (item.ebt_eligible) {
      return sum + (item.item_total * item.quantity);
    }
    return sum;
  }, 0) || 0;

  const showEbt = isEbtEnabled && hasEbtItems && ebtEligibleTotal > 0;

  const handleSelectMethod = async (method) => { // Renamed from handleSelectPaymentMethod
    if (!['card', 'ebt', 'solana_pay'].includes(method)) return;
    if(!currency || (method==='ebt'&&!isEbtEnabled) || (method==='solana_pay'&&!isSolanaPayEnabled))return;
    if ((method === 'card' && !cardsAvailable) || (method === 'ebt' && !ebtAvailable)) return;
    setSelecting(true);
    setError(null);

    try {
      console.log('Customer Display: Selecting payment method:', method);

      // Parent uses the scoped display workflow (including paired credentials).
      if (!handleMethodSelected) throw new Error('Display payment handler unavailable');
      await handleMethodSelected(method);
    } catch (error) {
      console.error('Error selecting payment method:', error);
      setError(error.message || 'Failed to select payment method');
      setSelecting(false);
    }
  };

  if (!order) {
    return (
      <div className="flex items-center justify-center h-screen bg-gradient-to-br from-blue-500 to-purple-600">
        <div className="text-center text-white">
          <Loader2 className="w-16 h-16 mx-auto mb-4 animate-spin" />
          <p className="text-2xl">Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-purple-600 via-blue-600 to-green-500 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl">
        {error && (
          <div className="mb-6 p-4 bg-red-500/20 border border-red-500 rounded-lg text-white max-w-md mx-auto">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-5 h-5" />
              <span>{error}</span>
            </div>
          </div>
        )}

        <div className="bg-white dark:bg-gray-800 rounded-3xl shadow-2xl p-8 md:p-12">
          <h2 className="text-3xl md:text-4xl font-bold text-center mb-4 text-gray-900 dark:text-white">
            Choose Payment Method
          </h2>
          <p className="text-center text-gray-600 dark:text-gray-400 mb-8 text-lg">
            Select how you'd like to pay
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
            {/* Credit/Debit Card */}
            {(isCardEnabled || !cardsAvailable) && (
              <button 
                className={`group relative p-8 disabled:cursor-not-allowed disabled:opacity-70 disabled:transform-none border-2 border-gray-200 dark:border-gray-700 rounded-2xl hover:border-blue-500 hover:shadow-xl transition-all duration-300 transform hover:scale-105 ${
                  selecting ? 'opacity-50 pointer-events-none' : ''
                }`}
                onClick={() => handleSelectMethod('card')}
                disabled={selecting || !cardsAvailable}
              >
                <div className="absolute inset-0 bg-gradient-to-br from-blue-500/10 to-blue-300/10 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity" />
                <div className="relative z-10">
                  <div className="flex justify-center mb-4">
                    <CreditCard className="w-16 h-16 text-blue-600 group-hover:text-blue-700 transition-colors" />
                  </div>
                  <h3 className="text-2xl font-bold mb-2 text-gray-900 dark:text-white group-hover:text-blue-600 transition-colors">
                    Credit/Debit Card
                  </h3>
                  <p className="text-gray-600 dark:text-gray-400 group-hover:text-gray-900 dark:group-hover:text-gray-200 transition-colors">
                    {cardsAvailable ? 'Tap or insert your card on the payment terminal' : 'Card terminal unavailable'}
                  </p>
                </div>
              </button>
            )}

            {/* Solana Pay */}
            {isSolanaPayEnabled && (
              <button
                onClick={() => handleSelectMethod('solana_pay')}
                className={`group relative p-8 disabled:cursor-not-allowed disabled:opacity-70 disabled:transform-none border-2 border-gray-200 dark:border-gray-700 rounded-2xl hover:border-purple-500 hover:shadow-xl transition-all duration-300 transform hover:scale-105 ${
                  selecting ? 'opacity-50 pointer-events-none' : ''
                }`}
                disabled={selecting}
              >
                <div className="absolute inset-0 bg-gradient-to-br from-purple-500/10 to-green-500/10 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity" />
                <div className="relative z-10">
                  <div className="flex justify-center mb-4">
<Wallet className="h-16 w-16 text-purple-600" aria-hidden="true" />
                  </div>
                  <h3 className="text-2xl font-bold mb-2 text-gray-900 dark:text-white group-hover:text-purple-600 transition-colors">
                    Solana Pay
                  </h3>
                  <p className="text-gray-600 dark:text-gray-400 group-hover:text-gray-900 dark:group-hover:text-gray-200 transition-colors">
                    Pay from your Solana wallet
                  </p>
                  <div className="mt-4 flex items-center justify-center gap-2 text-sm text-purple-600 dark:text-purple-400">
                    <span className="font-medium">Wallet payment</span>
                    <span>•</span>
                    <span className="font-medium">Verified on-chain</span>
                  </div>
                </div>
              </button>
            )}

            {/* EBT/SNAP */}
            {currency==='USD' && (!ebtAvailable || showEbt) && (
              <button 
                className={`group relative p-8 disabled:cursor-not-allowed disabled:opacity-70 disabled:transform-none border-2 border-gray-200 dark:border-gray-700 rounded-2xl hover:border-green-500 hover:shadow-xl transition-all duration-300 transform hover:scale-105 ${
                  selecting ? 'opacity-50 pointer-events-none' : ''
                }`}
                onClick={() => handleSelectMethod('ebt')}
                disabled={selecting || !ebtAvailable}
              >
                 <div className="absolute inset-0 bg-gradient-to-br from-green-500/10 to-emerald-300/10 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity" />
                <div className="relative z-10">
                  <div className="flex justify-center mb-4">
                    <Banknote className="w-16 h-16 text-green-600 group-hover:text-green-700 transition-colors" />
                  </div>
                  <h3 className="text-2xl font-bold mb-2 text-gray-900 dark:text-white group-hover:text-green-600 transition-colors">
                    EBT/SNAP
                  </h3>
                  <p className="text-gray-600 dark:text-gray-400 group-hover:text-gray-900 dark:group-hover:text-gray-200 transition-colors">
                    {ebtAvailable ? 'Pay with your EBT benefits' : 'Coming soon'}
                  </p>
                  <div className="text-lg text-green-600 dark:text-green-400 font-semibold mt-4">
                    {ebtAvailable ? `Eligible: ${formatMoney(ebtEligibleTotal,'USD',{showCode:true})}` : 'Not available for checkout yet'}
                  </div>
                </div>
              </button>
            )}

            {/* If no payment methods are enabled and there are no other options to show */}
            {!isCardEnabled && !isSolanaPayEnabled && !showEbt && (
              <div className="col-span-full text-center text-gray-700 dark:text-gray-300 mt-8">
                <AlertCircle className="w-16 h-16 mx-auto mb-4 text-gray-500 dark:text-gray-400" />
                <p className="text-2xl">No payment methods available</p>
                <p className="text-lg mt-2 opacity-80">
                  Please contact the merchant to enable payment options
                </p>
              </div>
            )}
          </div> {/* End of grid */}

          {/* Total display */}
          <div className="mt-8 pt-6 border-t border-gray-200 dark:border-gray-700">
            {showDualPrices ? (
              <div className="flex justify-around items-center">
                <div className="text-center">
                  <p className="text-gray-500 text-sm font-medium uppercase tracking-wide mb-1">Cash Price</p>
                  <p className="text-4xl font-extrabold text-green-600">{money(cashPrice)}</p>
                </div>
                <div className="text-gray-300 text-3xl font-light">|</div>
                <div className="text-center">
                  <p className="text-gray-500 text-sm font-medium uppercase tracking-wide mb-1">Card Price</p>
                  <p className="text-4xl font-extrabold text-blue-600">{money(cardPrice)}</p>
                </div>
              </div>
            ) : isSurchargeProgram ? (
              <div className="text-center">
                <p className="text-gray-600 dark:text-gray-400 text-lg mb-2">Total</p>
                <p className="text-4xl font-extrabold text-gray-900 dark:text-white">{money(order.total ?? cashPrice)}</p>
                <p className="text-xs text-gray-500 mt-2">A credit-card surcharge may apply at confirmation. Debit &amp; prepaid cards are never surcharged.</p>
              </div>
            ) : (
              <div className="text-center">
                <p className="text-gray-600 dark:text-gray-400 text-lg mb-2">Order Total</p>
                <p className="text-4xl font-extrabold text-gray-900 dark:text-white">
                  {money(order.total ?? 0)}
                </p>
              </div>
            )}
          </div>

        </div> {/* End of bg-white card */}

        {/* Secure payment footer */}
        <div className="mt-12 flex justify-center">
          <OpenTILLPaymentsLogo height="h-8" subtitle="Secure payments" />
        </div>
      </div> {/* End of w-full max-w-4xl */}
    </div>
  );
}
