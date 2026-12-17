import {useQuery} from '@tanstack/react-query';
import {openTILL} from '@/api/openTILLClient';

export const swapStatusKey = ['global-jupiter-swap'];

export function readSwapStatus(data) {
  if (data?.success!==true || typeof data.enabled!=='boolean' || !Number.isSafeInteger(data.version) || data.version<0) {
    throw new Error('Cannot verify the Jupiter Swap setting.');
  }
  return {enabled:data.enabled,version:data.version};
}

export default function useJupiterSwap() {
  const query=useQuery({
    queryKey:swapStatusKey,
    queryFn:async()=>readSwapStatus((await openTILL.functions.invoke('getJupiterSwapStatus',{})).data),
    refetchOnMount:'always',refetchOnWindowFocus:'always',refetchInterval:15000,staleTime:0,retry:false,
  });
  const known=query.isSuccess && query.isFetchedAfterMount && !query.isError;
  return {known,enabled:known&&query.data.enabled,version:known?query.data.version:null,
    error:query.isError,refresh:query.refetch};
}
