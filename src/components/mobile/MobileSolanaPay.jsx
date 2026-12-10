import SolanaPayScreen from '@/components/customer-display/SolanaPayScreen';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';

export default function MobileSolanaPay({ order, settings, merchant, onPaymentComplete, onBack, mobileToken }) {
  return <div className="min-h-screen bg-white text-gray-900 p-4">
    <Button variant="ghost" onClick={onBack}><ArrowLeft className="w-4 h-4 mr-2" />Back</Button>
    <SolanaPayScreen order={order} settings={settings} merchant={merchant} mobileToken={mobileToken} onPaymentComplete={onPaymentComplete}/>
  </div>;
}
