// Only the shared, public place directory is cached. A device fix is used once
// in memory to choose a place ID and never becomes part of the signup payload.
const placesUrl = new URL('../../server/data/admin-map-geography.json', import.meta.url);
let directory;
export function loadSignupPlaces() {
  directory ??= fetch(placesUrl, { credentials: 'omit' })
    .then(async response => {
      if (!response.ok) throw Error('Place directory unavailable');
      const data = await response.json();
      if (!Array.isArray(data?.countries) || !data.countries.length || !Array.isArray(data.cities) || !data.cities.length) {
        throw Error('Invalid place directory');
      }
      return data;
    })
    .catch(error => { directory = undefined; throw error; });
  return directory;
}

const radians = degrees => degrees * Math.PI / 180;
const validPoint = ({ latitude, longitude }) => Number.isFinite(latitude) && Math.abs(latitude) <= 90
  && Number.isFinite(longitude) && Math.abs(longitude) <= 180;

export function nearbySignupPlace(cities, coords) {
  if (!coords || !validPoint(coords) || !Number.isFinite(coords.accuracy) || coords.accuracy < 0 || coords.accuracy > 25000) return null;
  // Compare the haversine of the central angle, including across the date line.
  // The map directory has limited coverage. Don't guess a distant city.
  let best = Math.sin(35 / (2 * 6371)) ** 2;
  let match = null;
  const cosLatitude = Math.cos(radians(coords.latitude));
  for (const city of cities) {
    if (!validPoint(city)) continue;
    const distance = Math.sin(radians(city.latitude - coords.latitude) / 2) ** 2
      + cosLatitude * Math.cos(radians(city.latitude)) * Math.sin(radians(city.longitude - coords.longitude) / 2) ** 2;
    if (distance < best) {
      best = distance;
      match = { country: city.country, city_id: city.id };
    }
  }
  return match;
}

// Trigger permission synchronously while handling the user's button click.
export function locateSignupPlace(geolocation, places) {
  if (!geolocation?.getCurrentPosition) return Promise.resolve(null);
  return new Promise(resolve => {
    geolocation.getCurrentPosition(
      position => resolve(places.then(({ cities }) => nearbySignupPlace(cities, position.coords))),
      () => resolve(null),
      { enableHighAccuracy: false, maximumAge: 0, timeout: 10000 },
    );
  });
}

const searchable = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
export function findSignupCities(cities, country, query) {
  const term = searchable(query);
  if (!term || !country) return [];
  const matches = cities.filter(city => city.country === country &&
    [city.name, city.ascii].some(name => name && searchable(name).includes(term)));
  matches.sort((a, b) => searchable(a.name).indexOf(term) - searchable(b.name).indexOf(term));
  return matches.slice(0, 12);
}
