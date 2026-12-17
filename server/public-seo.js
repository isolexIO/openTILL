import {DEFAULT_SECTIONS} from '../shared/brochure-content.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import { PUBLIC_SITE_ORIGIN, PUBLIC_PAGE_CATALOG, resolvePublicSeo, isPublicSeoChip, publicFeatureSeoEntries, publicChipSeoEntry, publicBuilderSeoEntry, seoText } from '../shared/public-seo-catalog.mjs';
import { getPublicBuilderProfile } from './public-builder-profile.js';
import {chipWorkspaceDocument} from './chip-app-document.js';
import { publicHeadMeta, publicRobotsValue, publicStructuredData } from '../src/components/seo/metadata.mjs';

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
export const safeJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

const parseRecord = raw => {
  try { const value = typeof raw === 'string' ? JSON.parse(raw) : raw; return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; }
};

// This reader only returns the descriptive fields already visible in the public
// catalog. It never calls a pricing/payment service or renders arbitrary records.
export function createPublicSeoReaders({ pool, getFeaturePages }) {
  const readBuilderProfile = async id => {
    try { return await getPublicBuilderProfile(pool, id, {market:null}); }
    catch (error) { if (error.status === 404) return null; throw error; }
  };
  const chip = row => {
    const value = { ...parseRecord(row.record_json), id: row.id };
    if (!isPublicSeoChip(value)) return null;
    return Object.fromEntries(['id', 'name', 'short_description', 'long_description', 'image_url', 'category', 'status', 'is_active'].filter(key => value[key] !== undefined).map(key => [key, value[key]]));
  };
  return {
    readFeatures: getFeaturePages,
    readBuilderProfile,
    async readBuilderProfiles() {
      const [rows] = await pool.query("SELECT id,record_json FROM entity_records WHERE entity_name='Chip' ORDER BY id");
      const ids = [...new Set(rows.map(row => ({...parseRecord(row.record_json), id:row.id})).filter(isPublicSeoChip).map(value => value.builder_id).filter(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id)))];
      const profiles = await Promise.all(ids.map(readBuilderProfile));
      return profiles.filter(Boolean);
    },
    async readChip(id) {
      const [rows] = await pool.query("SELECT id,record_json FROM entity_records WHERE entity_name='Chip' AND id=? LIMIT 1", [id]);
      return rows.length ? chip(rows[0]) : null;
    },
    async readChips() {
      const [rows] = await pool.query("SELECT id,record_json FROM entity_records WHERE entity_name='Chip' ORDER BY id");
      return rows.map(chip).filter(Boolean);
    },
    async readBrochure() {
      const [rows] = await pool.query("SELECT record_json FROM entity_records WHERE entity_name='BrochureSettings' ORDER BY created_at DESC LIMIT 1");
      const settings = parseRecord(rows[0]?.record_json);
      const enabled = settings.enabled === true;
      const sections = Array.isArray(settings.sections) && settings.sections.length ? settings.sections : DEFAULT_SECTIONS;
      return { enabled, sections: enabled ? sections.slice(0, 200).filter(section => section && typeof section === 'object').map(section => ({ id: typeof section.id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(section.id) ? section.id : undefined, title: seoText(section.title, 150), description: seoText(section.description, 3500), bullets: Array.isArray(section.bullets) ? section.bullets.filter(value => typeof value === 'string').slice(0, 100).map(value => seoText(value, 600)) : [] })) : [] };
    },
  };
}

export function createPublicSeoDataRouter({ readBrochure }) {
  const router = Router();
  router.get('/brochure', async (_req, res) => {
    res.set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex');
    try { res.json(await readBrochure()); }
    catch { res.status(503).set('Retry-After', '60').json({ error: 'Public brochure temporarily unavailable' }); }
  });
  return router;
}

function headHtml(meta) {
  const structured = publicStructuredData(meta);
  return `<!-- openTILL public SEO:start -->\n<title>${escapeHtml(meta.title)}</title>\n${publicHeadMeta(meta).filter(([, , value]) => value).map(([key, name, value]) => `<meta ${key}="${name}" content="${escapeHtml(value)}" data-opentill-seo="true" />`).join('\n')}${meta.canonical ? `\n<link rel="canonical" href="${escapeHtml(meta.canonical)}" data-opentill-seo="true" />` : ''}${structured ? `\n<script type="application/ld+json" id="opentill-public-schema">${safeJson(structured)}</script>` : ''}\n<script type="application/json" id="opentill-public-seo-state">${safeJson(meta)}</script>\n<!-- openTILL public SEO:end -->`;
}

function publicFallback(meta) {
  if (!meta.indexable) return '';
  const links = (meta.links || []).filter(link => typeof link.href === 'string' && /^\/(?!\/)/.test(link.href) && !/[\\\u0000-\u0020]/.test(link.href));
  return `<main id="opentill-public-preview" style="max-width:72rem;margin:auto;padding:2rem;font-family:system-ui,sans-serif;line-height:1.6"><a href="/">openTILL</a><h1>${escapeHtml(meta.heading || meta.title)}</h1>${(meta.content?.length ? meta.content : [meta.description]).map(paragraph => `<p>${escapeHtml(paragraph)}</p>`).join('')}${links.length ? `<nav aria-label="Explore openTILL"><ul>${links.map(link => `<li><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></li>`).join('')}</ul></nav>` : ''}<p>Enable JavaScript to use the interactive openTILL application.</p></main>`;
}

export function renderPublicSeoHtml(template, meta) {
  // Remove only SEO tags, preserving CSP, manifests, icons and application code.
  const cleaned = template
    .replace(/<!-- openTILL public SEO:start -->[\s\S]*?<!-- openTILL public SEO:end -->/gi, '')
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\b[^>]*(?:name\s*=\s*["'](?:description|robots|twitter:[^"']+)["']|property\s*=\s*["']og:[^"']+["'])[^>]*>/gi, '')
    .replace(/<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*>/gi, '');
  return cleaned.replace(/<\/head>/i, `${headHtml(meta)}\n</head>`).replace(/<div\s+id=["']root["']\s*>\s*<\/div>/i, `<div id="root">${publicFallback(meta)}</div>`);
}

export function renderSitemap(entries) {
  const urls = [...new Set(entries.filter(meta => meta?.indexable && meta.status === 200 && meta.canonical?.startsWith(`${PUBLIC_SITE_ORIGIN}/`)).map(meta => meta.canonical))].sort();
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(url => `\n  <url><loc>${escapeHtml(url)}</loc></url>`).join('')}\n</urlset>\n`;
}

export const publicRobotsTxt = `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${PUBLIC_SITE_ORIGIN}/sitemap.xml\n`;

// Use the same HTML for people and crawlers; no user-agent sniffing. Install
// before express.static so directory-index handling cannot bypass metadata.
export function createPublicSeoMiddleware({ staticDir, readFeatures, readChip, readChips, readBuilderProfile = async () => null, readBuilderProfiles = async () => [], readBrochure = async () => ({ enabled: false, sections: [] }) }) {
  const indexFile = path.join(staticDir, 'index.html');
  return async function publicSeo(req, res, next) {
    if (!['GET', 'HEAD'].includes(req.method)) return next();
    let url;
    try { url = new URL(req.originalUrl || req.url, PUBLIC_SITE_ORIGIN); } catch { return next(); }
    const pathname = url.pathname;
    if (/^\/api(?:\/|$)/i.test(pathname)) return next();
    if (/^\/index\.html$/i.test(pathname)) return res.redirect(308, `/${url.search}`);
    if (pathname === '/robots.txt') return res.status(200).type('text/plain').set('Cache-Control', 'public, max-age=300').send(publicRobotsTxt);
    if (pathname === '/sitemap.xml') {
      try {
        const [features, chips, brochure, builders] = await Promise.all([readFeatures(), readChips(), readBrochure(), readBuilderProfiles()]);
        const brochureInput = { brochureEnabled: brochure.enabled, brochureSections: brochure.sections };
        const staticEntries = PUBLIC_PAGE_CATALOG.map(page => resolvePublicSeo({ pathname: page.path, ...brochureInput }));
        const brochureEntries = brochure.sections.map((section, index) => resolvePublicSeo({ pathname: `/brochure/feature/${section.id || index}`, ...brochureInput }));
        return res.status(200).type('application/xml').set('Cache-Control', 'no-store').send(renderSitemap([...staticEntries, ...publicFeatureSeoEntries(features), ...chips.map(publicChipSeoEntry), ...brochureEntries, ...builders.map(publicBuilderSeoEntry)]));
      } catch {
        // A transient database failure must not publish an empty replacement map.
        return res.status(503).type('text/plain').set('Retry-After', '60').set('Cache-Control', 'no-store').send('Sitemap temporarily unavailable.');
      }
    }
    // Files are handled by express.static; missing files retain a real 404.
    if (/\.[a-z0-9]{1,12}$/i.test(pathname)) return next();
    const routePath = pathname;
    const input = { pathname: routePath, search: url.search };
    let unavailable = false;
    try {
      if (/^\/features\/[^/]+\/?$/i.test(routePath)) input.featurePages = await readFeatures();
      if (/^\/chipdetail\/?$/i.test(routePath)) input.chip = await readChip(url.searchParams.get('id') || '');
      if (/^\/builderprofile\/?$/i.test(routePath)) input.builderProfile = await readBuilderProfile(url.searchParams.get('id') || '');
      if (/^\/brochure(?:\/feature\/[^/]+)?\/?$/i.test(routePath)) {
        const brochure = await readBrochure();
        input.brochureEnabled = brochure.enabled;
        input.brochureSections = brochure.sections;
      }
    } catch {
      unavailable = true;
      input.featurePages = null;
      input.chip = undefined;
      input.builderProfile = undefined;
    }
    let meta = resolvePublicSeo(input);
    if (meta.indexable) meta = { ...meta, requestPath: routePath };
    if (unavailable) meta = { ...meta, status: 503, indexable: false, title: 'Temporarily unavailable | openTILL', description: 'This public page is temporarily unavailable. Please try again shortly.', content: [] };
    try {
      const template = await fs.readFile(indexFile, 'utf8');
      // Independent response policy. Do not loosen this when editing the HTML template.
      res.set('Content-Security-Policy', [
        "object-src 'none'", "base-uri 'self'", "frame-ancestors 'self'", "script-src-attr 'none'",
        "script-src 'self' https://accounts.google.com https://*.paypal.com https://*.paypalobjects.com https://checkout.north.com https://metrics.north.com",
        "worker-src 'self' blob:",
      ].join('; '));
      res.status(meta.status).type('html').set('Cache-Control', 'no-store').set('X-Robots-Tag', publicRobotsValue(meta));
      if (unavailable) res.set('Retry-After', '60');
      return res.send(renderPublicSeoHtml(chipWorkspaceDocument(template, pathname), meta));
    } catch (error) { return next(error); }
  };
}
