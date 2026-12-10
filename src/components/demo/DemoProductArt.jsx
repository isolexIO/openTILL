import {useId, useState} from 'react';

// Local SVG illustrations keep the public demo fast and free of third-party
// image requests. Kitchen items reuse the existing openTILL pizza artwork.
export default function DemoProductArt({product, className = ''}) {
  const rawId = useId(), id = rawId.replace(/:/g, '');
  const [imageFailed, setImageFailed] = useState(false);
  if (product.image && !imageFailed) return <img src={product.image} alt="" aria-hidden="true" width="240" height="180" loading="lazy" decoding="async" className={`h-full w-full object-contain p-2 ${className}`} onError={() => setImageFailed(true)}/>;
  const art = product.art;
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 240 180" className={`h-full w-full ${className}`}>
    <defs>
      <linearGradient id={`${id}-cream`} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fffdf5"/><stop offset="1" stopColor="#d3c5a9"/></linearGradient>
      <linearGradient id={`${id}-pastry`} x1="0" y1="0" x2="0.5" y2="1"><stop stopColor="#ffe2a0"/><stop offset="0.5" stopColor="#d98b32"/><stop offset="1" stopColor="#ad5a22"/></linearGradient>
      <linearGradient id={`${id}-drink`} x1="0" y1="0" x2="0" y2="1"><stop stopColor={art === 'matcha' ? '#c4d99b' : '#d7a875'}/><stop offset="1" stopColor={art === 'matcha' ? '#668e3a' : '#785039'}/></linearGradient>
      <radialGradient id={`${id}-coffee`}><stop stopColor="#bc8150"/><stop offset="1" stopColor="#693e27"/></radialGradient>
    </defs>
    <ellipse cx="122" cy="154" rx="65" ry="10" fill="#273b4b" opacity="0.09"/>
    {(art === 'coffee' || art === 'matcha') && <>
      <ellipse cx="118" cy="144" rx="65" ry="13" fill={`url(#${id}-cream)`}/>
      <ellipse cx="118" cy="140" rx="52" ry="9" fill="#fffaf0"/>
      <path d="M161 77c41-9 44 48 2 45" fill="none" stroke="#d4c8b1" strokeWidth="15"/>
      <path d="M161 77c33-5 34 40 3 39" fill="none" stroke="#fffaf0" strokeWidth="7"/>
      <path d="M69 72h97l-5 51c-3 27-80 27-87 0z" fill={`url(#${id}-cream)`}/>
      <ellipse cx="117" cy="73" rx="49" ry="20" fill="#fffdf5"/>
      <ellipse cx="117" cy="73" rx="42" ry="15" fill={art === 'matcha' ? '#7f9e54' : `url(#${id}-coffee)`}/>
      <path d="M117 82c-8-3-22-8-20-14 2-7 15-6 20-1 5-5 18-6 20 1 2 6-12 11-20 14z" fill="#f6ead2"/>
      <path d="M98 44c-10-11 9-15 0-26m20 23c-9-11 8-16 0-28m20 31c-9-11 7-17 0-25" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" opacity="0.75"/>
      <path d="M79 87l4 33c1 9 11 12 18 13" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" opacity="0.6"/>
    </>}
    {art === 'iced' && <>
      <path d="M92 35h65l-7 110c-1 16-49 16-51 0z" fill="#f8f5ec" opacity="0.9" stroke="#ffffff" strokeWidth="4"/>
      <path d="M96 61h57l-6 82c-1 11-43 11-45 0z" fill={`url(#${id}-drink)`}/>
      <path d="M100 90h49l-4 53c-1 9-39 9-40 0z" fill="#ead4b3" opacity="0.75"/>
      <path d="M132 115l19-96h18" stroke="#425747" strokeWidth="7" strokeLinecap="round" fill="none"/>
      <g fill="#fffdf4" opacity="0.66" stroke="#ffffff" strokeWidth="2"><rect x="101" y="49" width="20" height="18" rx="4" transform="rotate(-15 110 58)"/><rect x="124" y="57" width="19" height="18" rx="4" transform="rotate(14 132 65)"/><rect x="104" y="76" width="19" height="18" rx="4" transform="rotate(10 112 83)"/></g>
      <ellipse cx="124" cy="35" rx="33" ry="7" fill="#fff" opacity="0.5"/>
      <path d="M105 101l3 35" stroke="#fff" strokeWidth="4" strokeLinecap="round" opacity="0.6"/>
    </>}
    {art === 'croissant' && <>
      <ellipse cx="120" cy="137" rx="80" ry="12" fill="#fff8e6"/>
      <path d="M47 129C18 93 55 51 91 56l58 0c37-5 73 37 44 73-4-23-23-35-38-26l-70 0c-15-9-34 3-38 26z" fill={`url(#${id}-pastry)`}/>
      <path d="M76 61c-16 16-12 43 2 51M95 57c-16 20-10 46 0 60m25-62c-13 20-12 46-1 65m26-63c11 21 10 44-1 60m23-55c16 16 12 41-1 50" stroke="#b96d2c" strokeWidth="6" fill="none" opacity="0.8"/>
      <path d="M83 64l8-2m14 1l8-1m17 1l7 1m15 5l6 4" stroke="#ffe7a2" strokeWidth="6" strokeLinecap="round"/>
    </>}
    {art === 'cookie' && <>
      <circle cx="120" cy="92" r="60" fill="#9e5f2b"/>
      <circle cx="119" cy="87" r="59" fill={`url(#${id}-pastry)`}/>
      <path d="M76 65l12-6 6 10-5 11-13-3zm49-21l12 2 4 10-9 8-10-7zm20 49l13-6 10 9-4 12-15-2zm-45 26l14-7 10 10-5 13-15-2zm-17-30l10-6 8 6-4 10-10 1zm43-5l10-7 7 11-4 8-11-1z" fill="#513426"/>
      <g fill="#ffe9bb" opacity="0.75"><circle cx="108" cy="56" r="3"/><circle cx="150" cy="71" r="3"/><circle cx="74" cy="106" r="3"/><circle cx="137" cy="120" r="3"/><circle cx="102" cy="90" r="2"/><circle cx="128" cy="65" r="2"/></g>
    </>}
    {art === 'muffin' && <>
      <path d="M77 93h86l-12 58H89z" fill="#c8a77f"/>
      <path d="M90 101l8 45m12-44l3 44m16-44l-2 44m19-45l-8 45" stroke="#ad885e" strokeWidth="4"/>
      <path d="M72 93c-12-19 1-37 16-40 7-27 43-34 60-11 29-1 45 29 28 50-20 12-84 17-104 1z" fill={`url(#${id}-pastry)`}/>
      <g fill="#57587e"><circle cx="96" cy="59" r="8"/><circle cx="132" cy="48" r="7"/><circle cx="151" cy="75" r="9"/><circle cx="113" cy="88" r="8"/><circle cx="80" cy="80" r="5"/></g>
      <path d="M105 43l9-3m15 31l7-2m-40 15l6 2" stroke="#ffe7ad" strokeWidth="5" strokeLinecap="round"/>
    </>}
    {art === 'pizza' && <><circle cx="120" cy="88" r="63" fill="#bd7135"/><circle cx="120" cy="85" r="58" fill="#eab96a"/><circle cx="120" cy="85" r="51" fill="#d15335"/><path d="M87 51q34-13 58 8l16 38-25 29-44-7-20-29z" fill="#f5d57a"/><g fill="#528045"><ellipse cx="96" cy="75" rx="7" ry="14" transform="rotate(40 96 75)"/><ellipse cx="142" cy="92" rx="7" ry="14" transform="rotate(-30 142 92)"/><ellipse cx="113" cy="110" rx="7" ry="12" transform="rotate(55 113 110)"/></g></>}
  </svg>;
}
