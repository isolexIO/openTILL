import React, { useState, useRef, useEffect } from 'react';
import { Globe, Check, ChevronDown } from 'lucide-react';
import { useLanguage } from '@/lib/i18n/useLanguage';

/**
 * Compact language dropdown. Adapts to light (merchant app) or dark (public)
 * backgrounds via the `variant` prop: 'dark' (default) for the public site,
 * 'light' for the merchant app nav.
 */
export default function LanguageSelector({ variant = 'dark', className = '' }) {
  const { language, setLanguage, languages, t, configured, translationStatus } = useLanguage();
  const [open, setOpen] = useState(false);
  const [search,setSearch] = useState('');
  const ref = useRef(null);

  useEffect(() => {
    const handler = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const current = languages.find((l) => l.code === language) || languages[0];
  const found=languages.filter(item=>[item.label,item.name,item.englishName,item.code].join(' ').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));

  const isDark = variant === 'dark';
  const triggerClasses = isDark
    ? 'text-white/90 hover:bg-white/10 border-white/20'
    : 'text-gray-700 hover:bg-gray-100 border-gray-200';
  const menuClasses = isDark
    ? 'bg-gray-900/95 border-white/10 text-white'
    : 'bg-white border-gray-200 text-gray-900';
  const itemHover = isDark ? 'hover:bg-white/10' : 'hover:bg-gray-100';

  return (
    <div className={`relative ${className}`} ref={ref}>
      <button
        type="button"
        onClick={() => {setOpen((o) => !o);setSearch('');}}
        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-sm font-medium transition-colors ${triggerClasses}`}
        aria-label={t('common.selectLanguage')}
        aria-expanded={open}
        aria-haspopup="listbox"
      >
        <Globe className="w-4 h-4" />
        <span className="hidden sm:inline">{current.label}</span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div
          className={`absolute end-0 mt-1 w-72 max-w-[90vw] whitespace-normal break-words rounded-md border shadow-lg z-50 ${menuClasses}`}
          onKeyDown={event=>{if(event.key==='Escape'){setOpen(false);ref.current?.querySelector('button')?.focus();}}}
        >
          <div className="p-2"><input autoFocus type="search" value={search} onChange={event=>setSearch(event.target.value)} aria-label={t('common.searchLanguage')} placeholder={t('common.searchLanguage')} className={`w-full rounded border px-3 py-2 text-sm ${isDark?'border-white/20 bg-gray-800 text-white':'border-gray-300 bg-white text-gray-900'}`}/></div>
          <div role="listbox" aria-label={t('common.language')} className="max-h-[min(50vh,24rem)] overflow-y-auto">
          {found.map((lang) => (
            <button
              key={lang.code}
              type="button"
              role="option"
              aria-selected={lang.code===language}
              onClick={() => {
                setLanguage(lang.code);
                setOpen(false);
              }}
              className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-sm transition-colors ${itemHover} ${
                lang.code === language ? 'font-semibold' : ''
              }`}
            >
              <span lang={lang.code} dir={lang.dir}>{lang.label}</span>
              {lang.code === language && <Check className="w-4 h-4" />}
            </button>
          ))}
          {!found.length&&<p className="px-3 py-2 text-sm">{t('common.noLanguages')}</p>}
          </div>
          <div className="space-y-2 border-t border-current/15 px-3 py-2 text-xs leading-relaxed">
            <p role="status">{translationStatus==='unavailable'?t('common.translationUnavailable'):configured?t('common.translationAutomatic'):t('common.translationSetup')}</p>
            <p>{t('common.translationPartial')}</p>
            {language!=='en'&&<button type="button" className="font-semibold underline" onClick={()=>{setLanguage('en');setOpen(false);}}>{t('common.translationOriginal')}</button>}
          </div>
        </div>
      )}
    </div>
  );
}
