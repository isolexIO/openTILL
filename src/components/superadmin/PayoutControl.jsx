import Ambassador from '@/components/payment/AmbassadorStripePanel';
import DUC from '@/components/payment/DUCPlatformPayoutPanel';
export default function PayoutControl(){return <div className="space-y-6"><Ambassador admin/><details><summary>Separate DUC payout reviews</summary><DUC admin/></details></div>;}
