import React, {useState} from 'react';
import { Building2, Mail, Phone, Globe } from 'lucide-react';
import {ambassadorBranding} from '@/lib/ambassadorBranding';
import {useAmbassadorFavicon} from '@/hooks/useAmbassadorFavicon';

export default function AmbassadorBanner({ ambassador }) {
  const [failedLogo,setFailedLogo]=useState('');
  useAmbassadorFavicon(ambassador?.favicon_url);
  if (!ambassador) return null;
  const brand=ambassadorBranding(ambassador),primary=brand.color;

  return (
    <section
      aria-label="Your referring ambassador"
      className="w-full rounded-2xl border shadow-sm overflow-hidden bg-white text-slate-900"
      style={{ borderColor: `${primary}33` }}
    >
      <div className="h-1.5" style={{ background: primary }} />
      <div className="p-4 flex items-center gap-3">
        {brand.logo&&failedLogo!==brand.logo ? (
          <img
            src={brand.logo}
            alt={brand.name+' logo'}
            onError={()=>setFailedLogo(brand.logo)}
            referrerPolicy="no-referrer"
            className="h-16 w-24 shrink-0 rounded-xl object-contain border border-slate-100 bg-white p-1"
          />
        ) : (
          <div
            className="w-12 h-12 rounded-xl flex items-center justify-center"
            style={{ backgroundColor: `${primary}1a` }}
          >
            <Building2 className="w-6 h-6" style={{ color: primary }} />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold text-slate-900 break-words">
            {brand.name || 'Ambassador'}
          </p>
          <p className="text-sm text-slate-600">Your referral partner</p>
        </div>
      </div>
      <div className="px-4 pb-4 flex flex-col gap-3 text-sm text-slate-700">
        {brand.email && (
          <a
            href={`mailto:${brand.email}`}
            className="flex items-center gap-2 hover:text-sky-800 underline-offset-4 hover:underline"
          >
            <Mail className="w-4 h-4 shrink-0" /> <span className="break-all">{brand.email}</span>
          </a>
        )}
        {brand.phone && (
          <a href={brand.phoneHref} className="flex items-center gap-2 hover:text-sky-800 underline-offset-4 hover:underline">
            <Phone className="w-4 h-4 shrink-0" /> {brand.phone}
          </a>
        )}
        {brand.website && (
          <a
            href={brand.website}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 hover:text-sky-800 underline-offset-4 hover:underline"
          >
            <Globe className="w-4 h-4 shrink-0" /> Website
          </a>
        )}
      </div>
    </section>
  );
}
