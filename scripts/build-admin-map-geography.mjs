// Build from local, public-domain Natural Earth downloads. No account data or
// network access is involved. See server/data/admin-map-geography.LICENSE.md.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const source = path.resolve(process.argv[2] || '');
const read = name => JSON.parse(fs.readFileSync(path.join(source, name), 'utf8')).features;
const round = value => Math.round(Number(value) * 10) / 10;
const countries = read('country-labels.geojson').flatMap(({properties: p}) => {
  const code = /^[A-Z]{2}$/.test(p.ISO_A2_EH) ? p.ISO_A2_EH : p.ISO_A2;
  if (!/^[A-Z]{2}$/.test(code) || !Number.isFinite(p.LABEL_X) || !Number.isFinite(p.LABEL_Y)) return [];
  return [{code, name: p.NAME_EN || p.NAME_LONG || p.ADMIN, aliases: [...new Set([p.NAME,p.NAME_LONG,p.ADMIN,p.FORMAL_EN,p.ISO_A3,p.ISO_A3_EH].filter(value => typeof value === 'string' && value !== '-99'))], latitude: round(p.LABEL_Y), longitude: round(p.LABEL_X)}];
}).sort((a,b) => a.name.localeCompare(b.name));
const codes = new Set(countries.map(country => country.code));
const cities = read('cities.geojson').flatMap(({properties: p}) => {
  if (!codes.has(p.iso_a2) || !Number.isFinite(p.latitude) || !Number.isFinite(p.longitude)) return [];
  return [{id: 'ne-' + p.ne_id, name: p.name, ascii: p.nameascii || p.name, country: p.iso_a2, region: p.adm1name || '', latitude: round(p.latitude), longitude: round(p.longitude)}];
}).sort((a,b) => a.name.localeCompare(b.name));
const digest = name => crypto.createHash('sha256').update(fs.readFileSync(path.join(source,name))).digest('hex');
fs.mkdirSync('server/data', {recursive:true});fs.mkdirSync('public/maps', {recursive:true});
fs.writeFileSync('server/data/admin-map-geography.json', JSON.stringify({source:'Natural Earth',country_sha256:digest('country-labels.geojson'),city_sha256:digest('cities.geojson'),countries,cities})+'\n');
const coordinate = ([lon,lat]) => `${round((lon+180)*1200/360)},${round((90-lat)*600/180)}`;
const outlines = read('countries.geojson').map(({geometry}) => {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return '<path d="' + polygons.map(polygon => polygon.map(ring => 'M'+ring.map(coordinate).join('L')+'Z').join('')).join('') + '"/>';
}).join('\n');
fs.writeFileSync('public/maps/world-outline.svg','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 600"><title>World country outlines</title><desc>Natural Earth public-domain reference map. Geographic summaries are approximate; boundaries are illustrative.</desc><g fill="#20334c" stroke="#405675" stroke-width="0.7" fill-rule="evenodd">'+outlines+'</g></svg>\n');
console.log(JSON.stringify({countries:countries.length,cities:cities.length}));
