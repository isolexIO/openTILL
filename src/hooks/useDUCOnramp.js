import {useQuery} from '@tanstack/react-query';
import {openTILL} from '@/api/openTILLClient';
import {onrampReady} from '@/lib/ducOnramp';
export default function useDUCOnramp() {
  const query=useQuery({queryKey:['duc-onramp-status'],queryFn:async()=>{const {data}=await openTILL.functions.invoke('getDUCOnrampStatus',{});return data;},staleTime:15000,refetchInterval:30000,retry:false});
  return {...query,status:query.data,ready:!query.isError&&onrampReady(query.data)};
}
