import { useQuery } from '@tanstack/react-query';
import { openTILL } from '@/api/openTILLClient';
import usePaymentAvailability from '@/hooks/usePaymentAvailability';
import {selectCardProvider} from '@/lib/cardGatewayRouting';

export default function useMerchantPayments(merchantId, {inPerson=false}={}) {
  const availability = usePaymentAvailability();
  const routingQuery = useQuery({
    queryKey: ['merchant-card-routing', merchantId], enabled: !!merchantId && merchantId !== 'demo',
    queryFn: async () => {const {data}=await openTILL.functions.invoke('getMerchantCardRouting',{merchant_id:merchantId});if(data?.success!==true)throw Error('Card routing unavailable');return data;},
    staleTime:15000,refetchInterval:30000,refetchOnWindowFocus:true,retry:1,
  });
  const routing=routingQuery.isError?null:routingQuery.data;
  const enabled=id=>routing?.gateways?.find(g=>g.id===id)?.enabled===true;
  const query = useQuery({
    queryKey: ['paypal-status', merchantId],
    enabled: !!merchantId && merchantId !== 'demo',
    queryFn: async () => {
      const {data} = await openTILL.functions.invoke('getPayPalStatus', {merchant_id:merchantId});
      if (!data?.success) throw new Error('PayPal availability could not be loaded');
      return data;
    },
    staleTime: 15000,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const paypal = query.isError ? null : query.data;
  const commerceQuery = useQuery({
    queryKey: ['moonpay-commerce-status', merchantId],
    enabled: !inPerson && !!merchantId && merchantId !== 'demo',
    queryFn: async () => {
      const {data} = await openTILL.functions.invoke('getMoonPayCommerceStatus', {merchant_id:merchantId});
      if (data?.success !== true) throw new Error('Merchant payment availability could not be loaded');
      return data;
    },
    staleTime: 15000, refetchInterval: 30000, refetchOnWindowFocus: true, retry: 1,
  });
  const commerce = commerceQuery.isError ? null : commerceQuery.data;
  const cardProvider = selectCardProvider({routing,commerce,paypalReady:paypal?.ready===true,inPerson});
  const paypalAvailable = cardProvider === 'paypal';
  const commerceAvailable = cardProvider === 'moonpay_commerce';
  return {
    ...availability,
    paypal,
    paypalAvailable,
    paypalCounterAvailable:enabled('paypal')&&paypal?.ready===true&&paypal.environment==='live'&&paypal.currency==='USD',
    commerce, commerceAvailable,
    northCardsAvailable: enabled('north')&&routing?.north_ready===true,
    terminalReady:routing?.terminal_ready===true,
    requestedTerminalProvider:routing?.requested_terminal_provider||null,
    cardsAvailable: !!cardProvider,
    cardProvider,
    stripeAvailable:cardProvider==='stripe',
    currency:routing?.currency||'USD',
    merchantCountry:routing?.merchant_country||null,
    solanaPayAvailable: enabled('solana_pay')&&routing?.currency==='USD',
    ebtAvailable:availability.ebtAvailable===true&&routing?.currency==='USD',
    manualTerminalAvailable: enabled('non_integrated_terminal'),
    isLoading: availability.isLoading || (!!merchantId && (routingQuery.isLoading || (!inPerson && (query.isLoading || commerceQuery.isLoading)))),
  };
}
