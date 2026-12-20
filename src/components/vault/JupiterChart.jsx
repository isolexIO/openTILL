import {Card, CardContent, CardHeader, CardTitle} from '@/components/ui/card';
import {useDUCMarket} from '@/lib/useDUCMarket';
import {DUC_MINT, DUC_SOURCE_URL, formatUSD} from '@/lib/ducPricing';

export default function JupiterChart() {
  const {market, isLoading} = useDUCMarket();
  return <Card><CardHeader><CardTitle>DUC market price</CardTitle></CardHeader><CardContent>
    <div className="rounded-lg bg-cyan-50 p-6 text-center text-cyan-950 space-y-4">
      <p className="text-3xl sm:text-4xl font-bold break-words">{market ? formatUSD(market.usd_per_duc)+' USD' : isLoading ? 'Loading price…' : 'Price unavailable'}</p>
      <p className="text-sm">Per DUC · Latest available CoinGecko price</p>
      {market&&<p className="text-xs">{market.last_trade_at?'Last trade':'Price last received'} {new Date(market.last_trade_at||market.observed_at).toLocaleString()}</p>}
      <a className="text-sm underline" href={market?.source_url||DUC_SOURCE_URL} target="_blank" rel="noopener noreferrer">View market source</a>
      <p className="text-xs font-mono break-all">Mint: {DUC_MINT}</p>
    </div>
    <p className="mt-4 text-sm">The last verified price stays in use while we check for changes every 30 seconds, subject to provider rate limits. Review the final amount and fees in your time-limited checkout quote.</p>
  </CardContent></Card>;
}
