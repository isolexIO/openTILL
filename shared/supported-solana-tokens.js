export const SUPPORTED_SOLANA_TOKENS=Object.freeze([
 {mint:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',symbol:'USDC',name:'USD Coin',decimals:6,image:'/tokens/usdc.png'},
 {mint:'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3',symbol:'SKR',name:'Seeker',decimals:6,image:'/tokens/skr.png'},
]);
export function tokenUnits(value,decimals){const s=String(value).trim();if(!Number.isInteger(decimals)||decimals<0||decimals>18||!/^\d+(\.\d+)?$/.test(s))throw Error('Enter a positive decimal amount');const [whole,fraction='']=s.split('.');if(fraction.length>decimals)throw Error('Amount has more precision than this token supports');const units=BigInt(whole)*10n**BigInt(decimals)+BigInt(fraction.padEnd(decimals,'0')||'0');if(units<=0n||units>18446744073709551615n)throw Error('Amount is outside the supported range');return units;}
export function aggregateTokenAccounts(rows){const grouped=new Map();for(const r of rows){if(!r?.mint)continue;const key=r.mint+'|'+r.program;const old=grouped.get(key);if(old)old.amount+=r.amount;else grouped.set(key,{...r});}return [...grouped.values()];}
