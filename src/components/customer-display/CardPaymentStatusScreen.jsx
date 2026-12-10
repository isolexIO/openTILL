import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Loader, CreditCard, ShieldCheck, AlertTriangle } from 'lucide-react';
import { openTILL } from '@/api/openTILLClient';
import {formatMoney,orderCurrency} from '../../../shared/currency.js';

export default function CardPaymentStatusScreen({ order, settings, onComplete, onPaymentSuccess, onSimulatePayment }) {
  // Support both prop names
  const handleComplete = onComplete || onPaymentSuccess;
  const [status, setStatus] = useState('processing'); // processing, succeeded, failed
  const [pollingCount, setPollingCount] = useState(0);
  const [demoError, setDemoError] = useState(null);
  const [simulating, setSimulating] = useState(false);
  const northSandbox = order?.is_demo === true && order?.payment_details?.provider === 'north_sandbox';
  const hostedPayment = northSandbox || ['paypal', 'moonpay_commerce'].includes(order?.payment_method);

  // CustomerDisplay polls using the paired station or merchant session.
  const statusConfig = {
    processing: {
      icon: Loader,
      text: 'Processing Payment...',
      subtext: 'Please wait while we authorize your card',
      color: 'text-blue-400',
      bgGradient: 'from-blue-900 to-indigo-900',
      animate: true,
    },
    succeeded: {
      icon: ShieldCheck,
      text: 'Payment Approved',
      subtext: 'Thank you for your payment',
      color: 'text-green-400',
      bgGradient: 'from-green-900 to-emerald-900',
      animate: false,
    },
    failed: {
      icon: AlertTriangle,
      text: 'Payment Declined',
      subtext: 'Please try another payment method',
      color: 'text-red-400',
      bgGradient: 'from-red-900 to-orange-900',
      animate: false,
    },
  };

  const config = statusConfig[status];
  const Icon = config.icon;

  return (
    <div className={`w-full h-full flex flex-col items-center justify-center text-white p-12 bg-gradient-to-br ${config.bgGradient}`}>
      <motion.div
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        className="text-center flex flex-col items-center gap-8"
      >
        <CreditCard className="w-24 h-24 text-white/50" />
        {order && <p className="text-3xl font-bold">{formatMoney(order.total,orderCurrency(order),{showCode:true})}</p>}
        <div className="flex flex-col items-center gap-4">
          <Icon className={`w-16 h-16 ${config.color} ${config.animate ? 'animate-spin' : ''}`} />
          <h1 className="text-5xl font-bold">{hostedPayment ? 'Awaiting online payment confirmation' : config.text}</h1>
          <p className="text-xl text-white/70">{northSandbox ? 'No real payment — this is an existing online sandbox attempt.' : hostedPayment ? 'This order has an existing online payment attempt. The cashier must check its status before taking another payment.' : config.subtext}</p>
        </div>
        
        {status === 'processing' && (
          <p className="text-sm text-white/50 mt-4">
            {hostedPayment ? 'Waiting for the server to verify the existing payment result.' : onSimulatePayment ? 'Choose the demo approval below.' : 'Follow the prompts on the payment terminal.'}
          </p>
        )}
        {onSimulatePayment && !hostedPayment && status === 'processing' && <div className="space-y-4">
          <p className="text-lg">Demo payment — no funds will move</p>
          <button type="button" disabled={simulating}
            className="rounded-xl bg-green-600 px-8 py-4 text-xl font-semibold disabled:opacity-50"
            onClick={async () => {
              setSimulating(true); setDemoError(null);
              try { await onSimulatePayment(); setStatus('succeeded'); }
              catch (error) { setDemoError(error.message); }
              finally { setSimulating(false); }
            }}>{simulating ? 'Simulating…' : 'Approve demo card payment'}</button>
          {demoError && <p role="alert" className="text-red-200">{demoError}</p>}
        </div>}
      </motion.div>
    </div>
  );
}
