import {useState} from 'react';
import {normalizeTokenImageUrl} from '../../../shared/token-image-policy.js';

export default function TokenAvatar({image, symbol, mint = '', className = 'h-8 w-8'}) {
  const src = normalizeTokenImageUrl(image);
  const [failedSrc, setFailedSrc] = useState(null);
  const label = symbol || (mint ? `${mint.slice(0, 4)}…${mint.slice(-4)}` : 'Token');
  if (src && failedSrc !== src) return <img src={src} alt={label} referrerPolicy="no-referrer" className={`${className} shrink-0 rounded-full object-contain bg-white/10`} onError={() => setFailedSrc(src)}/>;
  const hue = [...mint].reduce((hash, ch) => (hash * 31 + ch.charCodeAt(0)) % 360, 220);
  return <span role="img" aria-label={`${label} — image unavailable`} title={`${label} — token image unavailable`} className={`${className} inline-flex shrink-0 items-center justify-center rounded-full border border-white/20 text-xs font-bold text-white`} style={{backgroundColor: `hsl(${hue} 45% 30%)`}}>{(symbol || mint || '?').replace(/^\$/, '').slice(0, 2).toUpperCase()}</span>;
}
