import AdPlacement from '@/components/advertising/AdPlacement';
import { motion } from 'framer-motion';

export default function WelcomeScreen({ merchant }) {
  const primaryColor = merchant?.settings?.solana_pay?.enabled 
    ? '#10b981' 
    : (merchant?.settings?.blockchain?.enabled ? '#7B2FD6' : '#3B82F6');

  return (
    <div 
      className="min-h-screen flex flex-col items-center justify-center p-8 relative overflow-hidden"
      style={{
        background: `linear-gradient(135deg, ${primaryColor}20 0%, ${primaryColor}10 100%)`
      }}
    >
      {/* Animated background elements */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div 
          className="absolute top-20 left-20 w-96 h-96 rounded-full blur-3xl animate-pulse"
          style={{ background: `${primaryColor}20` }}
        ></div>
        <div 
          className="absolute bottom-20 right-20 w-96 h-96 rounded-full blur-3xl animate-pulse"
          style={{ background: `${primaryColor}15`, animationDelay: '1s' }}
        ></div>
      </div>

      {/* Content */}
      <div className="relative z-10 text-center max-w-4xl">
        {/* Logo or Business Name */}
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.5 }}
          className="mb-12"
        >
          <h1 className="text-7xl font-bold mb-4" style={{ color: primaryColor }}>
            {merchant?.business_name || 'Welcome'}
          </h1>
          <p className="text-3xl text-gray-600">
            Please wait while your order is being prepared
          </p>
        </motion.div>

        <div className="w-full max-w-3xl mx-auto mb-8"><AdPlacement placement="customer_display" empty={false}/></div>

        {/* Footer message */}
        <motion.p
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.5 }}
          className="text-2xl text-gray-500 mt-8"
        >
          Your cashier will assist you shortly
        </motion.p>
      </div>
    </div>
  );
}