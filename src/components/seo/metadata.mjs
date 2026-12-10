import { PUBLIC_SITE_ORIGIN } from '../../../shared/public-seo-catalog.mjs';

// Keep the HTML response and client-side navigation's structured data identical.
// Do not invent prices, reviews, ratings or provider approvals for rich results.
export function publicStructuredData(meta) {
  if (!meta.indexable || meta.status !== 200) return null;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': `${PUBLIC_SITE_ORIGIN}/#organization`, name: 'openTILL', url: `${PUBLIC_SITE_ORIGIN}/` },
      { '@type': 'WebSite', '@id': `${PUBLIC_SITE_ORIGIN}/#website`, name: 'openTILL', url: `${PUBLIC_SITE_ORIGIN}/`, publisher: { '@id': `${PUBLIC_SITE_ORIGIN}/#organization` } },
      { '@type': 'WebPage', '@id': `${meta.canonical}#webpage`, url: meta.canonical, name: meta.title, description: meta.description, isPartOf: { '@id': `${PUBLIC_SITE_ORIGIN}/#website` }, inLanguage: 'en' },
    ],
  };
}

export const publicRobotsValue = meta => meta.indexable && meta.status === 200 ? 'index, follow, max-image-preview:large' : 'noindex, nofollow';

export function publicHeadMeta(meta) {
  return [
    ['name', 'description', meta.description],
    ['name', 'robots', publicRobotsValue(meta)],
    ['property', 'og:site_name', 'openTILL'],
    ['property', 'og:type', 'website'],
    ['property', 'og:title', meta.title],
    ['property', 'og:description', meta.description],
    ['property', 'og:url', meta.canonical],
    ['property', 'og:image', meta.image],
    ['property', 'og:image:alt', 'openTILL'],
    ['name', 'twitter:card', 'summary_large_image'],
    ['name', 'twitter:title', meta.title],
    ['name', 'twitter:description', meta.description],
    ['name', 'twitter:image', meta.image],
  ];
}
