import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { resolvePublicSeo } from '../../../shared/public-seo-catalog.mjs';
import { publicHeadMeta, publicStructuredData } from './metadata.mjs';

function applyMetadata(meta) {
  document.title = meta.title;
  for (const [attribute, name, content] of publicHeadMeta(meta)) {
    const selector = `meta[${attribute}="${name}"]`;
    const matches = [...document.head.querySelectorAll(selector)];
    if (!content) { matches.forEach(element => element.remove()); continue; }
    const element = matches.shift() || document.createElement('meta');
    matches.forEach(duplicate => duplicate.remove());
    element.setAttribute(attribute, name);
    element.setAttribute('content', content || '');
    element.dataset.opentillSeo = 'true';
    if (!element.parentNode) document.head.appendChild(element);
  }
  const canonicals = [...document.head.querySelectorAll('link[rel="canonical"]')];
  if (!meta.canonical) canonicals.forEach(element => element.remove());
  else {
    const canonical = canonicals.shift() || document.createElement('link');
    canonicals.forEach(duplicate => duplicate.remove());
    canonical.rel = 'canonical';
    canonical.href = meta.canonical;
    canonical.dataset.opentillSeo = 'true';
    if (!canonical.parentNode) document.head.appendChild(canonical);
  }
  let schema = document.getElementById('opentill-public-schema');
  const data = publicStructuredData(meta);
  if (!data) schema?.remove();
  else {
    schema ||= document.createElement('script');
    schema.id = 'opentill-public-schema';
    schema.type = 'application/ld+json';
    schema.textContent = JSON.stringify(data);
    if (!schema.parentNode) document.head.appendChild(schema);
  }
}

export default function PublicSeo() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    const controller = new AbortController();
    const input = { pathname, search };
    const isFeature = /^\/features\/[^/]+\/?$/i.test(pathname);
    const isChip = /^\/chipdetail\/?$/i.test(pathname);
    const isBuilder = /^\/builderprofile\/?$/i.test(pathname);
    const isBrochure = /^\/brochure(?:\/feature\/[^/]+)?\/?$/i.test(pathname);
    if (isFeature) input.featurePages = null;
    let initial = resolvePublicSeo(input);
    // Preserve server-rendered dynamic metadata while its public API refreshes.
    const boot = document.getElementById('opentill-public-seo-state');
    if ((isFeature || isChip || isBuilder || isBrochure) && boot) {
      try {
        const value = JSON.parse(boot.textContent);
        const identity = new URL(value.canonical || '/', window.location.origin);
        const samePath = (value.requestPath || identity.pathname).toLowerCase().replace(/\/$/, '') === pathname.toLowerCase().replace(/\/$/, '');
        const sameId = !(isChip || isBuilder) || identity.searchParams.get('id') === new URLSearchParams(search).get('id');
        if (samePath && sameId && (value.kind === initial.kind || isBrochure)) initial = value;
      } catch { /* The shared resolver remains the safe fallback. */ }
    }
    boot?.remove();
    applyMetadata(initial);
    if (isFeature || isChip || isBuilder || isBrochure) {
      const id = isFeature ? pathname.split('/').filter(Boolean)[1] : new URLSearchParams(search).get('id') || '';
      const endpoint = isBrochure ? '/api/public/seo/brochure' : isFeature ? `/api/public/feature-pages/${encodeURIComponent(id)}` : isBuilder ? `/api/public/builders/${encodeURIComponent(id)}` : `/api/public/catalog/chips/${encodeURIComponent(id)}`;
      fetch(endpoint, { credentials: 'omit', signal: controller.signal })
        .then(async response => {
          if (!response.ok) {
            if (response.status === 404) return null;
            throw new Error('Public metadata unavailable');
          }
          return response.json();
        })
        .then(data => {
          if (controller.signal.aborted) return;
          applyMetadata(resolvePublicSeo({ ...input, ...(isBrochure ? { brochureEnabled: data?.enabled === true, brochureSections: data?.sections || [] } : isFeature ? { featurePages: data?.page ? [data.page] : [] } : isBuilder ? { builderProfile: data || null } : { chip: data?.item || null }) }));
        })
        .catch(() => { /* Keep server metadata on temporary network failures. */ });
    }
    return () => controller.abort();
  }, [pathname, search]);
  return null;
}
