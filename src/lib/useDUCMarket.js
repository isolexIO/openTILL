import {useEffect, useState} from 'react';
import {useQuery} from '@tanstack/react-query';
import {fetchDUCMarket, usableDUCMarket} from './ducPricing';

export function useDUCMarket() {
  const [now, setNow] = useState(Date.now);
  const query = useQuery({queryKey:['duc-live-market'], queryFn:({signal})=>fetchDUCMarket({signal}), staleTime:10000, refetchInterval:15000, retry:false, refetchOnWindowFocus:true});
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
  const available = usableDUCMarket(query.data, now);
  return {...query, market:available ? query.data : null, status:available ? null : query.error?.marketStatus || null, available, now};
}
