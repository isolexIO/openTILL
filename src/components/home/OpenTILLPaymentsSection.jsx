import PaymentGatewayChips from './PaymentGatewayChips';
import OpenTILLPaymentsLogo from '@/components/payment/OpenTILLPaymentsLogo';

export default function OpenTILLPaymentsSection() {
  return (
    <section id="opentill-payments" className="scroll-mt-40 bg-white px-5 py-10 dark:bg-gray-900 sm:py-14">
      <div className="mx-auto max-w-6xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 sm:flex-nowrap">
          <div>
            <h2 id="payment-chips-title" className="text-balance text-3xl font-bold tracking-tight text-gray-950 dark:text-white sm:text-4xl">Payment gateways</h2>
            <p className="mt-2 max-w-2xl leading-7 text-slate-600 dark:text-slate-300">Accept cash where enabled, let customers scan a Solana Pay QR code or connect a payment provider. Choose a gateway for setup details and Chip pricing.</p>
          </div>
          <OpenTILLPaymentsLogo width="w-[190px] sm:w-[220px]" height="h-[72px] sm:h-[85px]" cover />
        </div>
        <PaymentGatewayChips />
      </div>
    </section>
  );
}
