import {useDUCMarket} from '@/lib/useDUCMarket';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/useLanguage';

import { TICKER_SOURCE_URL } from '@/lib/tickerPrice';


export default function PriceTicker() {
  const { t } = useLanguage();
  const {market, status, isLoading:loading} = useDUCMarket();
  const quote = market ? {price:Number(market.usd_per_duc), change24h:null, sourceUrl:market.source_url, sourceName:'CoinGecko (GeckoTerminal)', symbol:'$DUC'} : null;
  const unavailable = !market;
  const sourceUrl = quote?.sourceUrl || TICKER_SOURCE_URL;
  const sourceName = 'CoinGecko (GeckoTerminal)';
  const sourceLabel = `View $DUC market on ${sourceName} (opens in a new tab)`;
  const tokenSymbol = '$DUC';

  if (loading || !quote || unavailable) {
    const statusText = status?.code === 'DUC_PRICE_RATE_LIMITED' ? 'Price feed busy · Retrying…' : 'Quotes paused · Retrying…';
    const statusTitle = `${statusText}. ${sourceLabel}`;
    return (
      <a href={sourceUrl} target="_blank" rel="noopener noreferrer" data-duc-marquee aria-label={statusTitle} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 cursor-pointer h-10 flex items-center justify-center bg-gray-900 text-white overflow-hidden px-2" title={statusTitle}>
        <div role="status" className={`flex flex-col items-center justify-center text-center leading-tight ${loading ? 'animate-pulse' : ''}`}>
          <span className="text-sm">{loading
            ? t('home.priceTicker.loading').replace('{token}', tokenSymbol)
            : `${tokenSymbol} · ${statusText}`}</span>
        </div>
      </a>
    );
  }

  const { price, change24h } = quote;
  const isPositive = change24h >= 0;
  const lastTrade = market.last_trade_at ? new Date(market.last_trade_at) : null;
  const checkedAt = market.last_checked_at || market.observed_at;
  const rateTitle = `Latest available CoinGecko price.${lastTrade ? ` Last trade: ${lastTrade.toLocaleString()}.` : ''}${checkedAt ? ` Last checked: ${new Date(checkedAt).toLocaleString()}.` : ''} Checks every 30 seconds, subject to provider rate limits. ${sourceLabel}`;

  const tickerItem = (
    <span className="mx-8 inline-flex items-center space-x-2">
      <span className="font-bold text-yellow-400">{tokenSymbol}</span>
      <span className="text-lg font-semibold">${price.toLocaleString('en-US',{maximumFractionDigits:12,minimumFractionDigits:2})}</span>
      <span className="text-xs text-cyan-100">Latest available{lastTrade && <> · Last trade {lastTrade.toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'})}</>}</span>
      {change24h !== null && <span className={`inline-flex items-center text-sm ${isPositive ? 'text-green-400' : 'text-red-400'}`}>
        {isPositive ? <TrendingUp className="w-3 h-3 mr-1" /> : <TrendingDown className="w-3 h-3 mr-1" />}
        {isPositive ? '+' : '-'}{Math.abs(change24h).toFixed(2)}% (24h)
      </span>}
    </span>
  );

  return (
    <a href={sourceUrl} target="_blank" rel="noopener noreferrer" data-duc-marquee aria-label={rateTitle} title={rateTitle} className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 cursor-pointer h-10 flex items-center bg-gradient-to-r from-gray-900 via-blue-900 to-gray-900 text-white overflow-hidden">
      <style>{`
        @keyframes marquee {
          0% { transform: translateX(0); }
          100% { transform: translateX(-50%); }
        }
        .animate-marquee { animation: marquee 20s linear infinite; }
        [data-duc-marquee]:is(:hover,:focus-visible) .animate-marquee { animation-play-state: paused; }
        @media (prefers-reduced-motion: reduce) { .animate-marquee { animation: none; } }
      `}</style>
      <div className="animate-marquee whitespace-nowrap inline-block">
        {tickerItem}{tickerItem}{tickerItem}{tickerItem}
      </div>
    </a>
  );
}
