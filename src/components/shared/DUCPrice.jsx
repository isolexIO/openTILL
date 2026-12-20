import {useDUCMarket} from '@/lib/useDUCMarket';
import {ducEstimate, formatDUC, formatUSD, chipUSDPrice} from '@/lib/ducPricing';

export default function DUCPrice({usd, chip, className='', suffix='', showSource=false, estimateOnly=false}) {
  const {market, now, isLoading} = useDUCMarket();
  const value = chip ? chipUSDPrice(chip) : usd;
  const valid = value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0;
  const estimate = ducEstimate(value, market, now);
  const retained = market?.price_status === 'retained';
  const rateTitle = market ? `Latest available CoinGecko rate.${market.last_trade_at ? ` Last trade: ${new Date(market.last_trade_at).toLocaleString()}.` : ''} Checks every 30 seconds, subject to provider rate limits.` : undefined;
  if(chip?.billing_type==='INCLUDED')return <span className={'inline-flex flex-wrap items-baseline gap-2 '+className}><span className="font-semibold">Included</span><span className="text-sm font-normal">With the core system · $0 USD</span></span>;
  if(chip?.billing_type==='FREE')return <span className={'inline-flex flex-wrap items-baseline gap-2 '+className}><span className="font-semibold">Free</span><span className="text-sm font-normal">0 DUC ($0 USD)</span></span>;
  return <span className={'inline-flex flex-wrap items-baseline gap-x-2 gap-y-1 '+className}>
    <span className="font-semibold">{!valid ? 'USD price not set' : estimate === null ? (isLoading ? 'Loading DUC price…' : 'DUC price unavailable') : estimate === 0 ? '0 DUC' : `≈ ${formatDUC(estimate)} DUC`}{suffix}</span>
    {valid && !estimateOnly && <span className="text-sm font-normal">({formatUSD(value)} USD)</span>}
    {retained && estimate > 0 && <span className="text-xs font-normal" title={rateTitle}>Latest available rate</span>}
    {showSource && market && <a className="text-xs font-normal underline" title={rateTitle} href={market.source_url} target="_blank" rel="noopener noreferrer">CoinGecko · Checked {new Date(market.last_checked_at || market.observed_at).toLocaleTimeString()}</a>}
  </span>;
}

export function DUCBalanceValue({amount, className=''}) {
  const {market} = useDUCMarket();
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return null;
  return <span className={className}>{market ? `≈ ${formatUSD(Number(amount)*Number(market.usd_per_duc))} USD · CoinGecko${market.price_status === 'retained' ? ' · Latest available rate' : ''}` : 'USD value unavailable'}</span>;
}
