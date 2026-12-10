import usePaymentGateways from '@/hooks/usePaymentGateways';

// Do not mount a disabled merchant form: its effects may load configuration or
// start onboarding. Admin mode is supplied only by the Super Admin workspace;
// the server continues to authorize every configuration read and write.
export default function PaymentGatewaySettingsGate({ provider, admin = false, children }) {
  const gateways = usePaymentGateways();
  if (admin) return children;
  if (gateways.isLoading) return <p role="status" className="p-4 text-sm">Checking available payment gateways…</p>;
  if (gateways.isError) return <div className="space-y-3 rounded-xl border p-4"><p role="alert">Payment gateway availability could not be checked.</p><button type="button" onClick={() => gateways.refresh()} className="text-sm font-semibold text-indigo-700 underline dark:text-indigo-300">Retry</button></div>;
  if (!gateways.enabled(provider)) return <p role="status" className="rounded-xl border p-4 text-sm">This payment gateway is not enabled by Super Admin. Choose an available gateway in openTILL Payments.</p>;
  return children;
}
