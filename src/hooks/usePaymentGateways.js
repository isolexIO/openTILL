import { useQuery } from '@tanstack/react-query';
import { openTILL } from '@/api/openTILLClient';
import { gatewayEnabled } from '@/lib/paymentGatewayVisibility';

export const PAYMENT_GATEWAYS_QUERY_KEY = ['card-gateways'];

export default function usePaymentGateways() {
  const query = useQuery({
    queryKey: PAYMENT_GATEWAYS_QUERY_KEY,
    queryFn: async () => {
      const { data } = await openTILL.functions.invoke('getCardGateways', {});
      if (data?.success !== true || !Array.isArray(data.gateways)) throw new Error('Gateway availability could not be loaded.');
      return data;
    },
    staleTime: 15000,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const data = query.isError ? null : query.data;
  return {
    data,
    ready: data?.success === true,
    enabled: id => gatewayEnabled(data, id),
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refresh: query.refetch,
  };
}

export { usePaymentGateways };
