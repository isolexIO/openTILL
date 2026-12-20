import QuickGuide from '@/components/support/QuickGuide';
import { memo, useMemo, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { merchantCountriesForLanguage } from '../../../shared/merchant-country.js';
import { useLanguage } from '@/lib/i18n/useLanguage';
import cells from '@/assets/country-flag-cells.json';
import './CountryMarquee.css';

// The flag-icons atlas uses 16 columns and 16 rows. Locale sorting only
// changes the order of the flags, never the image assigned to a country.
const positions = Object.fromEntries(Object.entries(cells).map(([code, index]) => [
  code, { backgroundPosition: ((index % 16) * 100 / 15) + '% ' + (Math.floor(index / 16) * 100 / 15) + '%' },
]));

function CountryMarquee() {
  const { language } = useLanguage();
  const [paused, setPaused] = useState(false);
  const flags = useMemo(() => merchantCountriesForLanguage(language).map(({ code, name }) => (
    <span key={code} role="img" data-flag={code} title={name} aria-label={name}
      className="country-marquee__flag" style={positions[code]} />
  )), [language]);
  const label = paused ? 'Resume scrolling flags' : 'Pause scrolling flags';

  return (
    <div className="country-marquee" data-paused={paused} dir="ltr" role="group"
      aria-label="Merchant signup countries and territories, page help">
      <div className="country-marquee__window" tabIndex={0} aria-label="Country flags" role="group">
        <div className="country-marquee__track">
          <div className="country-marquee__set">{flags}</div>
          <div className="country-marquee__set" aria-hidden="true">{flags}</div>
        </div>
      </div>
      <button className="country-marquee__control" type="button" aria-label={label} title={label}
        onClick={() => setPaused(value => !value)}>
        {paused ? <Play aria-hidden="true" size={14} fill="currentColor" /> : <Pause aria-hidden="true" size={14} fill="currentColor" />}
      </button>
      <QuickGuide area="page" variant="header" />
    </div>
  );
}

export default memo(CountryMarquee);
