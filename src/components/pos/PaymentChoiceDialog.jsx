import useMerchantPayments from '@/hooks/useMerchantPayments';
import {formatMoney,merchantCurrency,orderCurrency} from '../../../shared/currency.js';
import React from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Loader2, DollarSign, CreditCard, Banknote, CheckCircle, Wallet } from 'lucide-react';

export default function PaymentChoiceDialog({ 
  isOpen, 
  onClose, 
  onCashSelected,
  onEbtSelected,
  onCustomerTerminalSelected, 
  onWalletSelected,
  onSolanaSelected,
  onPayPalSelected,
  order,
  cart = [],
  totals,
  settings,
  waitingForCustomer,
  customerSelectedMethod
}) {
  
  const currency=order?.id ? orderCurrency(order) : merchantCurrency({settings});
  const money=(amount)=>formatMoney(amount,currency,{showCode:true});
  const {cardsAvailable, ebtAvailable, solanaPayAvailable, paypalCounterAvailable} = useMerchantPayments(settings?.merchant_id || order?.merchant_id, {inPerson:true});
  const solanaReady = currency==='USD' && solanaPayAvailable && settings?.solana_pay?.enabled && settings?.solana_pay?.wallet_address;
  // Check if EBT is enabled and there are EBT-eligible items
  const isEbtEnabled = currency==='USD' && settings?.payment_gateways?.ebt?.enabled;
  const hasEbtItems = cart.some(item => item?.ebt_eligible);
  const ebtEligibleTotal = parseFloat(totals?.ebtEligibleTotal || 0);
  const showEbtOption = isEbtEnabled && hasEbtItems && ebtEligibleTotal > 0;

  console.log('PaymentChoiceDialog: Rendering', {
    isOpen,
    waitingForCustomer,
    customerSelectedMethod,
    orderId: order?.id,
    showEbtOption
  });

  if (waitingForCustomer) {
    return (
      <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent className="sm:max-w-md dark:bg-gray-800 dark:border-gray-700">
          {settings?.demo_session && <Button onClick={onCashSelected}>Simulate payment at POS</Button>}
          <DialogHeader>
            <DialogTitle className="dark:text-white">Waiting for Customer</DialogTitle>
          </DialogHeader>
          <div className="py-8 text-center space-y-4">
            <Loader2 className="w-16 h-16 mx-auto animate-spin text-blue-600" />
            <div>
              <p className="text-lg font-medium mb-2 dark:text-white">
                {customerSelectedMethod 
                  ? `Customer selected: ${customerSelectedMethod}`
                  : 'Customer is selecting payment method...'}
              </p>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {customerSelectedMethod
                  ? 'Proceeding with payment...'
                  : 'Please wait while the customer makes their selection on the customer display.'}
              </p>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md dark:bg-gray-800 dark:border-gray-700">
        <DialogHeader>
          <DialogTitle className="dark:text-white">Select Payment Method</DialogTitle>
        </DialogHeader>
        {settings?.demo_session && <Button onClick={onCashSelected}>Simulate payment at POS</Button>}
        
        <div className="py-6 space-y-4">
          <p className="text-center text-gray-600 dark:text-gray-300 mb-4">
            How would you like to collect payment?
          </p>

          <div className="grid gap-3">
            {/* Cash Payment */}
            <Button
              onClick={onCashSelected}
              variant="outline"
              className="h-20 flex items-center justify-start gap-4 hover:bg-green-50 dark:hover:bg-green-900/20 hover:border-green-500 dark:border-gray-600 dark:text-white"
            >
              <DollarSign className="w-8 h-8 text-green-600 dark:text-green-400" />
              <div className="text-left">
                <div className="font-semibold text-lg">Cash</div>
                <div className="text-sm text-gray-500 dark:text-gray-400">Process cash payment at POS</div>
              </div>
            </Button>

            {/* EBT Payment */}
            {(!ebtAvailable || showEbtOption) && (
              <Button
                onClick={() => { if (ebtAvailable) onEbtSelected?.(); }}
                disabled={!ebtAvailable}
                variant="outline"
                className="h-20 flex items-center justify-start gap-4 hover:bg-green-50 dark:hover:bg-green-900/20 hover:border-green-500 dark:border-gray-600 dark:text-white"
              >
                <Banknote className="w-8 h-8 text-green-600 dark:text-green-400" />
                <div className="text-left">
                  <div className="font-semibold text-lg">EBT/SNAP</div>
                  <div className="text-sm text-gray-500 dark:text-gray-400">
                    {ebtAvailable ? `Eligible: ${money(ebtEligibleTotal)}` : 'Coming soon'}
                  </div>
                </div>
              </Button>
            )}

            {/* Customer Display */}
            <Button
              onClick={onCustomerTerminalSelected}
              variant="outline"
              className="h-20 flex items-center justify-start gap-4 hover:bg-blue-50 dark:hover:bg-blue-900/20 hover:border-blue-500 dark:border-gray-600 dark:text-white"
            >
              <CreditCard className="w-8 h-8 text-blue-600 dark:text-blue-400" />
              <div className="text-left">
                <div className="font-semibold text-lg">Customer Display</div>
                <div className="text-sm text-gray-500 dark:text-gray-400">
                  Send payment options to the customer display
                </div>
              </div>
            </Button>

            {paypalCounterAvailable&&onPayPalSelected&&!settings?.demo_session&&<Button onClick={onPayPalSelected} variant="outline" className="h-20 justify-start gap-4"><img src="/paypal-logo.svg" alt="" className="w-8 h-8"/><div className="text-left"><div className="font-semibold text-lg">PayPal</div><div className="text-sm">Customer scans a QR and pays on their phone</div></div></Button>}
            {(solanaPayAvailable || settings?.demo_session) && <Button onClick={onSolanaSelected} disabled={!solanaReady && !settings?.demo_session} className="h-20 justify-start gap-4 bg-purple-700 hover:bg-purple-800 text-white disabled:opacity-70">
              <Wallet className="w-8 h-8" />
              <div className="text-left"><div className="font-semibold text-lg">Solana Pay</div><div className="text-sm">{settings?.demo_session ? 'Try a simulated wallet payment' : solanaReady ? 'Scan a QR code or open a Solana wallet' : 'Merchant wallet setup required'}</div></div>
            </Button>}
            <Button onClick={() => { if (cardsAvailable || settings?.demo_session) onWalletSelected?.(); }} disabled={!cardsAvailable && !settings?.demo_session} variant="outline" className="h-20 justify-start gap-4 disabled:opacity-70">
              <CreditCard className="w-8 h-8" /><div className="text-left"><div className="font-semibold text-lg">Credit / Debit Card</div><div className="text-sm">{settings?.demo_session ? 'Try a simulated terminal payment' : cardsAvailable ? 'Send the total to your card terminal' : 'Terminal setup required'}</div></div>
            </Button>
          </div>

          {ebtAvailable && showEbtOption && (
            <div className="mt-4 p-3 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-700 rounded-lg">
              <div className="flex items-start gap-2">
                <CheckCircle className="w-5 h-5 text-green-600 dark:text-green-400 mt-0.5" />
                <div className="text-sm text-green-800 dark:text-green-200">
                  <strong>EBT/SNAP eligible items detected</strong>
                  <p className="mt-1">
                    {money(ebtEligibleTotal)} can be paid with EBT benefits. 
                    {ebtEligibleTotal < parseFloat(totals?.cashTotal || 0) && 
                      ` Remaining balance can be paid with ${cardsAvailable ? 'cash or card' : 'cash'}.`
                    }
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
