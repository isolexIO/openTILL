import {Button} from '@/components/ui/button';
import OpenTILLPaymentsLogo from '@/components/payment/OpenTILLPaymentsLogo';

export default function StepNorthOnboarding({formData,onNext,onBack}) {
  return <div className="space-y-5">
    <div className="text-center">
      <OpenTILLPaymentsLogo height="h-24" width="w-44"/>
      <h2 className="mt-3 text-2xl font-bold text-slate-900">Set up openTILL Payments</h2>
      <p className="mt-2 text-slate-600">Card processing is set up separately from your openTILL account.</p>
    </div>
    <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
      {formData.accept_card ? <>
        <p>After creating your account and proving ownership of your wallet, open <strong>Payments → North cards</strong> from your merchant menu.</p>
        <p>When Simplified Enrollment is available, enter your business established date, one-time and recurring billing percentages totaling 100%, and previous card-processing history. Authorize openTILL Payments to prepare your application through North’s Merchant Boarding API.</p>
        <p>North is the processing provider. Complete its hosted business verification, identity checks and agreements directly with North. If API enrollment is unavailable, use your assigned North AppSubmit link or request onboarding help. Your original ambassador referral stays attached in openTILL.</p>
        <p>North approval and MID linkage do not activate card payments. Online checkout and in-person terminals each need the appropriate approved setup. Supported terminals and hardware terms are arranged separately.</p>
      </> : <p>You can finish setting up your openTILL account without card processing. If you add card payments later, open Payments and follow the available onboarding steps.</p>}
    </div>
    <div className="flex gap-3">
      <Button variant="outline" className="flex-1" onClick={onBack}>Back</Button>
      <Button className="flex-1 bg-blue-700 text-white" onClick={onNext}>Continue account setup</Button>
    </div>
  </div>;
}
