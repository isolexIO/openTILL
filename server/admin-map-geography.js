import fs from 'node:fs';
const data = JSON.parse(fs.readFileSync(new URL('./data/admin-map-geography.json', import.meta.url), 'utf8'));
export const mapCountries = Object.freeze(data.countries);
export const mapCities = Object.freeze(data.cities);
export const normalizedPlace = value => typeof value === 'string' ? value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() : '';
const countryByCode = new Map(mapCountries.map(value => [value.code, value]));
const cityById = new Map(mapCities.map(value => [value.id, value]));
const countryNames = new Map();
for (const country of mapCountries) for (const alias of [country.code, country.name, ...country.aliases]) {
  const key=normalizedPlace(alias),previous=countryNames.get(key);
  countryNames.set(key,previous===undefined||previous===country.code?country.code:null);
}
countryNames.set('uk', 'GB'); countryNames.set('usa', 'US');
export function recognizedCountry(value) {return countryNames.get(normalizedPlace(value)) || null;}
export function mapPlace(countryCode, cityId = null) {
  const country = countryByCode.get(countryCode);
  if (!country) return null;
  if (cityId) {
    const city = cityById.get(cityId);
    if (!city || city.country !== countryCode) return null;
    return {key: city.id, precision: 'city', country_code: country.code, country: country.name, city: city.name, region: city.region, latitude: city.latitude, longitude: city.longitude};
  }
  return {key: 'country-' + country.code, precision: 'country', country_code: country.code, country: country.name, city: null, region: null, latitude: country.latitude, longitude: country.longitude};
}
export function recordedMapPlace(record) {
  const code = recognizedCountry(record?.country || record?.business_country || record?.address_country || record?.location_country);
  if (!code) return null;
  const city = normalizedPlace(record.city || record.address_city || record.location_city);
  const region = normalizedPlace(record.state || record.region || record.address_state || record.location_state);
  if (city) {
    let candidates = mapCities.filter(value => value.country === code && [value.name, value.ascii].some(name => normalizedPlace(name) === city));
    if (candidates.length > 1 && region) candidates = candidates.filter(value => normalizedPlace(value.region) === region);
    if (candidates.length === 1) return mapPlace(code, candidates[0].id);
  }
  // Country is explicitly known; its marker is labeled a country summary. An
  // unknown city is never guessed or looked up through an external geocoder.
  return mapPlace(code);
}
export function searchMapCities(country, query) {
  const needle = normalizedPlace(query);
  if (!countryByCode.has(country) || needle.length < 2) return [];
  return mapCities.filter(city => city.country === country && [city.name, city.ascii, `${city.name} ${city.region}`].some(value => normalizedPlace(value).includes(needle))).slice(0, 30).map(({id,name,region}) => ({id,name,region}));
}
