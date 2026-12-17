export const ASSETS = Object.freeze({
  SOL: {mint:'So11111111111111111111111111111111111111112',decimals:9},
  USDC: {mint:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',decimals:6},
  DUC: {mint:'HduiwhPVavapx13moQDcg5Tk7YNyGoR3S8n94SZhL5o4',decimals:6},
});

export function stripeHostedURL(raw) {
  const url=new URL(raw);
  const hash=url.searchParams.get('session_hash');
  if(url.origin!=='https://crypto.link.com'||url.username||url.password||url.pathname!=='/'||url.hash||
     [...url.searchParams.keys()].length!==1||!/^[-_a-zA-Z0-9]{20,2048}={0,2}$/.test(hash||''))throw Error('Invalid Stripe destination');
  return url.href;
}

export function stripeFundingURL(data,{walletAddress,asset,direction}) {
  if(direction!=='buy'||!['SOL','USDC'].includes(asset)||data?.provider!=='stripe_onramp'||data.success!==true||
     data.pays_order!==false||data.environment!=='live'||data.network!=='solana'||data.asset!==asset||
     data.wallet_address!==walletAddress||!walletAddress||data.locked!==true)throw Error('Stripe funding details changed. Refresh your wallet and try again.');
  return stripeHostedURL(data.url);
}

export function jupiterAmount(from,to,amount) {
  if(typeof from!=='string'||typeof to!=='string'||!Object.hasOwn(ASSETS,from)||!Object.hasOwn(ASSETS,to)||from===to||typeof amount!=='string'||
    !/^(0|[1-9]\d{0,8})(\.\d{1,9})?$/.test(amount))throw Error('Enter a positive amount and select two different tokens.');
  const [whole,decimal='']=amount.split('.');
  const places=ASSETS[from].decimals;
  if(decimal.length>places)throw Error('Use at most '+places+' decimals for '+from+'.');
  const value=BigInt(whole+decimal.padEnd(places,'0'));
  if(value<=0n)throw Error('Enter a positive amount.');
  return String(value);
}

export function tokenDisplay(symbol,raw) {
  if(!Object.hasOwn(ASSETS,symbol)||typeof raw!=='string'||!/^[1-9]\d{0,19}$/.test(raw))throw Error('Invalid quote');
  const places=ASSETS[symbol].decimals;
  const num=raw.padStart(places+1,'0');
  return num.slice(0,-places)+('.'+num.slice(-places)).replace(/0+$/,'').replace(/\.$/,'');
}

export function jupiterURL(from,to) {
  if(typeof from!=='string'||typeof to!=='string'||!Object.hasOwn(ASSETS,from)||!Object.hasOwn(ASSETS,to)||from===to)throw Error('Choose a valid token pair.');
  return 'https://jup.ag/swap/'+ASSETS[from].mint+'-'+ASSETS[to].mint+'?ref=opentill';
}
