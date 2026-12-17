import {useQuoteExpiry} from '@/lib/useQuoteExpiry';
import {assertPaymentQuoteOpen,canReplacePaymentQuote} from '@/lib/paymentQuoteExpiry';
import { useState, useEffect } from 'react';
import { openTILL } from '@/api/openTILLClient';
import { Button } from '@/components/ui/button';
import { Loader2, CheckCircle, AlertCircle, ExternalLink, Copy, Check } from 'lucide-react';
import { Progress } from '@/components/ui/progress';

export default function SolanaPayScreen({ order, settings, merchant, onPaymentComplete, targetType = 'order', invoiceToken, checkoutToken, mobileToken }) {
  const [qrCode, setQrCode] = useState(null);
  const [paymentUrl, setPaymentUrl] = useState('');
  const [reference, setReference] = useState('');
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [tokenAmount, setTokenAmount] = useState(0);
  const [feeQuote,setFeeQuote]=useState(null);
  const fee=feeQuote?.platform_fee;
  const [tokenPrice, setTokenPrice] = useState(null);
  const [checkAttempts, setCheckAttempts] = useState(0);
  const [copied, setCopied] = useState(false);
  const [expiresAt,setExpiresAt]=useState(null);
  const [checkedExpired,setCheckedExpired]=useState(false);
  const [noPaymentSent,setNoPaymentSent]=useState(false);
  const [checking,setChecking]=useState(false);
  const {expired,secondsLeft}=useQuoteExpiry(expiresAt);
  const replaceAllowed=canReplacePaymentQuote({expiresAt,checkedExpired,noPaymentSent});
  const MAX_CHECK_ATTEMPTS = 120;

  const [token, setToken] = useState(settings?.solana_pay?.accepted_token || 'USDC');
  const [network, setNetwork] = useState(settings?.solana_pay?.network || 'mainnet');

  useEffect(() => {
    initiateSolanaPayment();
  }, []);

  useEffect(() => {
    if (status === 'waiting' && checkAttempts >= MAX_CHECK_ATTEMPTS) { setStatus('error'); setError('Payment confirmation is taking longer than expected. Check your wallet before retrying.'); return; }
    if (status === 'waiting' && reference && checkAttempts < MAX_CHECK_ATTEMPTS) {
      const timer = setTimeout(() => {
        checkTransaction();
      }, 3000);
      return () => clearTimeout(timer);
    }
  }, [status, reference, checkAttempts]);

  const initiateSolanaPayment = async () => {
    if(reference&&!canReplacePaymentQuote({expiresAt,checkedExpired,noPaymentSent})){setError('Check the existing payment before requesting another quote.');return;}
    try {
      console.log('SolanaPay: Initiating Solana payment...');
      setStatus('loading');
      setError(null);

      console.log('SolanaPay: Selected token:', token);

      // The server derives the recipient, amount, token and network from the saved target.
      const txData = {
        target_type: targetType, fee_disclosure_version: 1,
        merchant_id: order.merchant_id || merchant?.id || settings?.merchant_id,
        ...(targetType === 'invoice' ? {invoice_id: order.id, invoice_token: invoiceToken} : {order_id: order.id}),
        ...(checkoutToken ? {checkout_token: checkoutToken} : {}),
        ...(mobileToken ? {mobile_token: mobileToken} : {}),
      };

      const txResult = await openTILL.functions.invoke('createSolanaPayTransaction', txData);

      if (!txResult.data?.success) {
        throw new Error(txResult.data?.error || 'Failed to create payment URL');
      }

      console.log('SolanaPay: Transaction created successfully');
      setFeeQuote(txResult.data.platform_fee?txResult.data:null);
      setPaymentUrl(txResult.data.paymentUrl);
      setExpiresAt(txResult.data.expires_at);
      setCheckedExpired(false);
      setNoPaymentSent(false);
      if (txResult.data.token) setToken(txResult.data.token);
      if (txResult.data.network) setNetwork(txResult.data.network);
      setCheckAttempts(0);
      setTokenPrice(txResult.data.token_price);
      if (Number.isFinite(txResult.data.amount)) setTokenAmount(txResult.data.amount);
      setReference(txResult.data.reference);

      // Generate QR code
      console.log('SolanaPay: Generating QR code...');
      const qrResult = await openTILL.functions.invoke('generateSolanaPayQR', {
        paymentUrl: txResult.data.paymentUrl,
        size: 400
      });


      if (!qrResult.data?.success) {
        console.error('SolanaPay: QR generation failed:', qrResult.data);
        throw new Error(qrResult.data?.error || 'Failed to generate QR code');
      }

      console.log('SolanaPay: QR code generated successfully');
      // Try both possible property names
      const qrDataUrl = qrResult.data.qrCodeDataUrl || qrResult.data.qrCode;
      if (!qrDataUrl) {
        throw new Error('QR code data not found in response');
      }
      setQrCode(qrDataUrl);
      setStatus('waiting');

    } catch (err) {
      console.error('SolanaPay: Error initiating payment:', err);
      setError(err.message || 'Failed to initialize Solana Pay');
      setStatus('error');
    }
  };

  const checkTransaction = async () => {
    if(checking)return;setChecking(true);setCheckedExpired(false);
    try {
      setCheckAttempts(prev => prev + 1);
      console.log(`SolanaPay: Checking transaction (attempt ${checkAttempts + 1}/${MAX_CHECK_ATTEMPTS})...`);

      const result = await openTILL.functions.invoke('findSolanaPayTransaction', {
        reference: reference,
        network: network,
        recipient: settings?.solana_pay?.wallet_address
      });


      if (result.data?.expired) { setStatus('expired'); setCheckedExpired(true); setError(null); return; }
      if (result.data?.found && result.data?.confirmed) {
        console.log('SolanaPay: Transaction confirmed!', result.data.signature);
        setStatus('confirmed');
        
        // Wait 2 seconds then call onPaymentComplete
        setTimeout(() => {
          console.log('SolanaPay: Calling onPaymentComplete callback');
          if (onPaymentComplete) {
            onPaymentComplete(true, {
              payment_method: 'solana_pay',
              signature: result.data.signature,
              ...(fee?{platform_fee:fee,customer_token_amount:feeQuote.customer_amount}:{}),
              timestamp: new Date().toISOString()
            });
          }
        }, 2000);
      }
    } catch (error) {
      console.error('SolanaPay: Error checking transaction:', error);
      setError('Payment verification is unavailable. Preserve this request and check again before paying.');
    } finally { setChecking(false); }
  };

  const handleCopyUrl = () => {
    try{assertPaymentQuoteOpen(expiresAt);}catch(e){setError(e.message);return;}
    navigator.clipboard.writeText(paymentUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const progress = (checkAttempts / MAX_CHECK_ATTEMPTS) * 100;

  if (status === 'loading') {
    return (
      <div className="flex flex-col items-center justify-center p-8">
        <Loader2 className="w-16 h-16 animate-spin text-blue-600 mb-4" />
        <p className="text-lg font-medium">Preparing Solana Pay...</p>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-center">
        <AlertCircle className="w-16 h-16 text-red-600 mb-4" />
        <h3 className="text-xl font-bold mb-2">{reference?'Check payment status':'Payment setup failed'}</h3>
        <p className="text-gray-600 mb-4">{error}</p>
        {reference?<Button disabled={checking} onClick={checkTransaction}>Check existing payment</Button>:<Button onClick={initiateSolanaPayment}>Try Again</Button>}
      </div>
    );
  }

  if (status === 'confirmed') {
    return (
      <div className="flex flex-col items-center justify-center p-8 text-center">
        <CheckCircle className="w-20 h-20 text-green-600 mb-4 animate-bounce" />
        <h3 className="text-2xl font-bold mb-2">Payment Confirmed!</h3>
        {fee&&<p>Paid ${(fee.total_cents/100).toFixed(2)} including the ${(fee.usd_cents/100).toFixed(2)} openTILL fee.</p>}
        <p className="text-gray-600">Your transaction has been confirmed on the Solana blockchain.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center p-4">
      <div className="text-center mb-6">
        <h2 className="text-2xl font-bold mb-2">{expired?'Payment quote expired':`Scan to Pay with ${token}`}</h2>
        <div className="space-y-1">
          <p className="break-all text-3xl font-bold text-green-600">
            {fee?feeQuote.customer_amount:tokenAmount.toLocaleString(undefined, {maximumFractionDigits: 9})} {token}
          </p>
          {fee?<div className="mx-auto max-w-sm rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-left text-sm text-indigo-950">
            <dl className="space-y-1 tabular-nums">
              <div className="flex justify-between gap-4"><dt>Merchant total</dt><dd>${Number(feeQuote.usd_amount).toFixed(2)}</dd></div>
              <div className="flex justify-between gap-4"><dt>openTILL platform fee ({(fee.bps/100).toFixed(2)}%)</dt><dd>${(fee.usd_cents/100).toFixed(2)}</dd></div>
              <div className="flex justify-between gap-4 border-t border-indigo-200 pt-1 font-bold"><dt>Customer total</dt><dd>${(fee.total_cents/100).toFixed(2)} USD</dd></div>
            </dl>
            <p className="mt-2 text-xs">One approval sends {feeQuote.merchant_amount} {token} to the merchant and {fee.amount} {token} to openTILL.</p>
            {Number(fee.transfer_cost)>0&&<p className="mt-1 text-xs">The token total above includes {fee.transfer_cost} {token} in token transfer costs.</p>}
            {token==='CUSTOM'&&<p className="mt-1 break-all font-mono text-xs">Mint {feeQuote.mint}</p>}
            <p className="mt-1 text-xs">Use a wallet that supports Solana Pay transaction requests. Review any additional SOL costs for network fees and new token accounts before signing.</p>
          </div>:<p className="text-lg text-gray-600">
            ≈ ${Number(order.total).toFixed(2)} USD
          </p>}
          {tokenPrice && token !== 'USDC' && token !== 'USDT' && (
            <p className="text-sm text-gray-500">
              1 {token} = ${tokenPrice.toLocaleString(undefined,{maximumSignificantDigits:8})}
            </p>
          )}
        </div>
      </div>

      {!expired && qrCode && (
        <div className="bg-white p-4 rounded-xl shadow-lg mb-6">
          <img src={qrCode} alt="Solana Pay QR Code" className="w-64 max-w-full h-auto" />
        </div>
      )}

      {!expired&&<div className="w-full mb-6">
        <div className="flex items-center gap-2 mb-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleCopyUrl}
            className="flex-1"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 mr-2" />
                Copied!
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 mr-2" />
                Copy Payment Link
              </>
            )}
          </Button>
          <a
            href={paymentUrl}
            onClick={event=>{try{assertPaymentQuoteOpen(expiresAt);}catch(e){event.preventDefault();setError(e.message);}}}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center"
          >
            <Button variant="outline" size="sm">
              <ExternalLink className="w-4 h-4" />
            </Button>
          </a>
        </div>
      </div>}

      {expired?<div className="w-full rounded bg-amber-50 p-3 text-sm text-amber-900 space-y-3"><p>Do not pay using the old QR or link. Any payment already sent must be checked before continuing.</p><Button disabled={checking} onClick={checkTransaction}>{checking?'Checking…':'Check existing payment'}</Button><label className="flex items-start gap-2"><input type="checkbox" checked={noPaymentSent} disabled={!checkedExpired||checking} onChange={e=>setNoPaymentSent(e.target.checked)}/>I checked my wallet and have not sent payment for this quote.</label><Button disabled={!replaceAllowed||checking} onClick={initiateSolanaPayment}>Request a fresh quote</Button></div>:<p className="mb-4 text-sm">Quote expires in {Math.floor(secondsLeft/60)}:{String(secondsLeft%60).padStart(2,'0')}.</p>}
      {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
      {!expired&&<div className="w-full space-y-2 mb-4">
        <div className="flex justify-between text-sm text-gray-600">
          <span>Waiting for payment...</span>
          <span>{checkAttempts}/{MAX_CHECK_ATTEMPTS}</span>
        </div>
        <Progress value={progress} className="h-2" />
      </div>}

      {!expired&&<div className="text-center text-sm text-gray-500">
        <p>Scan the QR code with your Solana wallet</p>
        <p className="mt-1">or click the link to open your wallet app</p>
      </div>}
    </div>
  );
}
