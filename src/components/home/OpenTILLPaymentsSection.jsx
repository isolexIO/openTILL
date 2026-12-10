import PaymentGatewayChips from './PaymentGatewayChips';
import {useAuth} from '@/lib/AuthContext';
import {signupReferral} from '@/lib/referralEntry';
import {merchantEntryUrl} from '@/lib/merchantEntry';
import React from 'react';
import { motion } from 'framer-motion';
import { Button } from '@/components/ui/button';
import { CreditCard, Zap, CheckCircle, ArrowRight } from 'lucide-react';
import OpenTILLPaymentsLogo from '@/components/payment/OpenTILLPaymentsLogo';
import { useLanguage } from '@/lib/i18n/useLanguage';

export default function OpenTILLPaymentsSection() {
  const {user: entryUser} = useAuth();
  const { t } = useLanguage();
  const BENEFITS = ['Pay from a compatible Solana wallet', 'QR checkout with on-chain confirmation', 'Add PayPal checkout with the PayPal Chip', 'Cash checkout where your merchant enables it'];

  return (
    <section id="opentill-payments" className="py-24 bg-white dark:bg-gray-900">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center mb-12">
          <div className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-full text-sm font-bold mb-4">
            <CreditCard className="w-4 h-4" />
            Payment options for your business
          </div>

          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            whileInView={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.6 }}
            viewport={{ once: true }}
            className="flex justify-center mb-6"
          >
            <OpenTILLPaymentsLogo width="w-[260px] sm:w-[350px]" height="h-[110px] sm:h-[130px]" cover />
          </motion.div>

          <h2 className="text-3xl md:text-4xl font-bold mb-4 text-gray-900 dark:text-white">
            Build the checkout your business needs.
          </h2>
          <p className="text-xl text-gray-600 dark:text-gray-300 max-w-2xl mx-auto">
            Choose your payment gateway Chips, connect your accounts, and see what’s available at a glance.
          </p>
        </div>

        <PaymentGatewayChips />
        {/* Benefits */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-16 max-w-5xl mx-auto">
          {BENEFITS.map((b) => (
            <div
              key={b}
              className="flex items-start gap-2 bg-gray-50 dark:bg-gray-800 rounded-lg p-4 border border-gray-200 dark:border-gray-700"
            >
              <CheckCircle className="w-5 h-5 text-green-500 flex-shrink-0 mt-0.5" />
              <span className="text-sm text-gray-700 dark:text-gray-300">{b}</span>
            </div>
          ))}
        </div>

        <div className="text-center">
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Button
              size="lg"
              className="bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white px-4 sm:px-8 h-auto sm:h-10 whitespace-normal sm:whitespace-nowrap"
              onClick={() => { window.location.href = merchantEntryUrl(entryUser, signupReferral()); }}
            >
              <Zap className="w-5 h-5 mr-2" />
              {t('home.payments.ctaStart')}
              <ArrowRight className="ml-2 w-5 h-5" />
            </Button>

          </div>
        </div>
      </div>
    </section>
  );
}
