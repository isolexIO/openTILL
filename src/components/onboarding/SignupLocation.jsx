import { useLayoutEffect, useRef, useState } from 'react';
import { LocateFixed, MapPin } from 'lucide-react';
import { findSignupCities, loadSignupPlaces, locateSignupPlace } from '@/lib/signupLocation';

export default function SignupLocation({ value, onChange, disabled = false, light = false }) {
  const [places, setPlaces] = useState(null);
  const [mode, setMode] = useState('idle');
  const [query, setQuery] = useState('');
  const attempt = useRef(0);
  const country = value?.country || '';
  const city = value?.city_id && places?.cities.find(item => item.id === value.city_id && item.country === country);
  const label = [city?.name, city?.region, places?.countries.find(item => item.code === country)?.name || country].filter(Boolean).join(', ');
  const manual = mode === 'manual' || mode === 'unavailable';
  const waiting = mode === 'locating' || mode === 'loading';
  const results = manual && places ? findSignupCities(places.cities, country, query) : [];

  // A late permission response must not change a signup in progress or
  // restore a choice after cancellation, a manual edit or leaving the page.
  useLayoutEffect(() => {
    if (disabled) setMode('idle');
    return () => { attempt.current++; };
  }, [disabled]);

  function choose(selection, nextMode = 'idle') {
    attempt.current++;
    setMode(nextMode);
    setQuery('');
    onChange(selection);
  }

  async function start(automatic) {
    const id = ++attempt.current;
    setQuery('');
    setMode(automatic ? 'locating' : 'loading');
    try {
      const directory = loadSignupPlaces();
      const location = automatic ? locateSignupPlace(navigator.geolocation, directory).catch(() => null) : null;
      const [data, match] = await Promise.all([directory, location]);
      if (id !== attempt.current) return;
      setPlaces(data);
      if (match) choose(match);
      else setMode(automatic ? 'unavailable' : 'manual');
    } catch {
      if (id === attempt.current) setMode('failed');
    }
  }

  const secondary = light ? 'text-slate-600' : 'text-slate-300';
  const accent = light ? 'text-blue-800' : 'text-cyan-200';
  const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:opacity-60';
  const link = `min-h-10 rounded px-1 text-sm font-semibold underline underline-offset-4 ${accent} ${focus}`;
  const input = `mt-1 block min-h-11 w-full rounded-lg border px-3 text-base ${focus} ${light ? 'border-slate-400 bg-white text-slate-950' : 'border-slate-600 bg-[#080f20] text-white placeholder:text-slate-400'}`;

  return (
    <fieldset disabled={disabled} className={`min-w-0 rounded-xl border px-4 pb-3 pt-2 ${light ? 'border-slate-300 bg-slate-50 text-slate-900' : 'border-white/15 bg-[#080f20]/50 text-slate-100'}`}>
      <legend className="px-1 text-sm font-semibold">
        <MapPin className={`mr-1 inline h-4 w-4 ${accent}`} aria-hidden="true" />
        Approximate location <span className={`font-normal ${secondary}`}>(optional)</span>
      </legend>
      <p className={`text-sm leading-relaxed ${secondary}`}>Share a city or country on openTILL’s private admin map. Your exact coordinates stay on this device.</p>

      <div role="status" aria-live="polite" className="text-sm">
        {country && <p className={`mt-2 break-words font-semibold ${accent}`}><span translate="no">{label}</span>{!value.city_id && ' · Country only'}</p>}
        {mode === 'locating' && <p className="mt-2">Looking for a nearby city…</p>}
        {mode === 'loading' && <p className="mt-2">Loading places…</p>}
        {mode === 'unavailable' && <p className="mt-2">We couldn’t match a nearby city. Choose a place below or skip this step.</p>}
        {mode === 'failed' && <p className="mt-2">Places couldn’t load. Try again or continue without a location.</p>}
      </div>

      {manual && (
        <div className="mt-3 space-y-3">
          <label className="block text-sm font-medium">Country
            <select className={input} value={country} onChange={event => choose(event.target.value ? { country: event.target.value, city_id: null } : null, 'manual')}>
              <option value="">Select a country</option>
              {places.countries.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
            </select>
          </label>
          {country && <div>
            <label className="block text-sm font-medium">City (optional)
              <input className={input} type="search" autoComplete="off" placeholder="Search for a city" maxLength={80}
                value={query} onChange={event => setQuery(event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
            </label>
            {query.trim() && (results.length ? (
              <ul className="mt-1 max-h-44 overflow-auto rounded-lg border border-slate-500">
                {results.map(item => <li key={item.id}>
                  <button type="button" className={`block min-h-11 w-full px-3 py-2 text-left text-sm hover:bg-blue-400/15 focus-visible:bg-blue-400/15 ${focus}`}
                    onClick={() => choose({ country, city_id: item.id })}>
                    <span translate="no">{[item.name, item.region].filter(Boolean).join(', ')}</span>
                  </button>
                </li>)}
              </ul>
            ) : <p className={`mt-1 text-sm ${secondary}`}>No matching city. Try another spelling or use just your country.</p>)}
          </div>}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        {!manual && !waiting && !country && <button type="button"
          className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-semibold ${focus} ${light ? 'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100' : 'border-cyan-300/40 bg-cyan-300/10 text-cyan-200 hover:bg-cyan-300/20'}`}
          onClick={() => start(true)}><LocateFixed aria-hidden="true" className="h-4 w-4" />Use my location</button>}
        {!manual && mode !== 'loading' && <button type="button" className={link} onClick={() => start(false)}>{country ? 'Change' : 'Choose manually'}</button>}
        {manual && country && <button type="button" className={link} onClick={() => choose({ country, city_id: null })}>Use country only</button>}
        {(waiting || country || manual) && <button type="button" className={link} onClick={() => choose(null)}>{country ? 'Clear location' : 'Cancel'}</button>}
      </div>
    </fieldset>
  );
}
