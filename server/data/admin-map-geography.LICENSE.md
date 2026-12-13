# Local map reference data

Source: Natural Earth (public domain), downloaded 2026-12-03.

- Terms: https://www.naturalearthdata.com/about/terms-of-use/
- Country outlines: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_admin_0_countries.geojson
- Country reference points: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson
- Cities: https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places_simple.geojson

The original country labels and city coordinates are rounded to one decimal degree. Country pins are labeled country summaries; city pins identify public city centers, never individual addresses or device locations. The gazetteer is not exhaustive. Unknown or ambiguous cities fall back only to an explicitly recorded, recognized country, and missing countries remain unknown.

`scripts/build-admin-map-geography.mjs` regenerates the compact server dataset and local SVG from those downloaded files named `countries.geojson`, `country-labels.geojson`, and `cities.geojson`. Source SHA-256 digests are recorded in the dataset. The signup picker loads a public copy of the same Natural Earth reference file on demand to match a city locally. The private map uses the local SVG and protected aggregate endpoint. Account locations are not sent to Natural Earth, external map providers, or geocoders.
