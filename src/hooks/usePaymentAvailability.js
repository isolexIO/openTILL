import { useQuery } from '@tanstack/react-query';
import { openTILL } from '@/api/openTILLClient';

export const PAYMENT_AVAILABILITY_QUERY_KEY = ['payment-availability'];

// Platform availability never substitutes for a merchant's processor approval.
export default function usePaymentAvailability() {
  const query = useQuery({
    queryKey: PAYMENT_AVAILABILITY_QUERY_KEY,
    queryFn: async () => {
      const { data } = await openTILL.functions.invoke('getPaymentAvailability', {});
      if (data?.success !== true) throw new Error('Payment availability could not be loaded');
      return data;
    },
    staleTime: 15000,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  const data = query.isError ? null : query.data;
  const card = data?.card === 'available' ? 'available' : 'coming_soon';
  const ebt = data?.ebt === 'available' ? 'available' : 'coming_soon';
  return {
    card,
    ebt,
    solana_pay: 'available',
    version: data?.version,
    cardsAvailable: card === 'available',
    ebtAvailable: ebt === 'available',
    isLoading: query.isLoading,
    refresh: query.refetch,
  };
}

export { usePaymentAvailability };
