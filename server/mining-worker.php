<?php
// CLI only. The web app supplies validated parameters and owner-scoped stop history.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$crmRoot = getenv('OPENTILL_CRM_ROOT');
if (!$crmRoot || !is_dir($crmRoot) || !is_file($crmRoot . '/mobile-app/Mining.php')) {
    fwrite(STDERR, "Mining backend unavailable: configure an authorized CRM installation.\n");
    exit(1);
}
chdir($crmRoot);
require_once 'mobile-app/Mining.php';
// Dense commercial areas can be served by a small OSM map extract without
// waiting for an Overpass radius query. Fall back to radius search in sparse areas.
function nearbyBusinesses($origin, $radius, $category) {
    $lat = round($origin['lat'], 4);
    $lon = round($origin['lon'], 4);
    $dy = min(0.006, $radius / 69);
    $dx = min(0.02, $dy / cos(deg2rad($lat)));
    $bbox = implode(',', [max(-180,$lon-$dx),$lat-$dy,min(180,$lon+$dx),$lat+$dy]);
    $data = IsolexMining::cache('osm-map:'.$bbox, 3600, function() use ($bbox) {
        return IsolexMining::http('https://api.openstreetmap.org/api/0.6/map.json?bbox='.$bbox);
    });
    $nodes = [];
    foreach ($data['elements'] as $e) if ($e['type'] === 'node') $nodes[$e['id']] = [$e['lat'],$e['lon']];
    $places = [];
    foreach ($data['elements'] as $e) {
        $t = $e['tags'] ?? [];
        if (empty($t['name'])) continue;
        $amenity = $t['amenity'] ?? '';
        $kind = null;
        if (in_array($amenity,['cafe','restaurant','fast_food','pub','bar','food_court'],true)) $kind = 'food';
        elseif (!empty($t['shop']) && $t['shop'] !== 'vacant') $kind = 'retail';
        elseif (!empty($t['craft']) || (!empty($t['office']) && !in_array($t['office'],['government','ngo','association','religion','diplomatic','political_party'],true))) $kind = 'services';
        elseif (in_array($amenity,['pharmacy','bank','fuel'],true)) $kind = 'other';
        if (!$kind || ($category !== 'all' && $category !== $kind)) continue;
        if ($e['type'] === 'node') $point = $nodes[$e['id']];
        elseif ($e['type'] === 'way') {
            $coords = array_filter(array_map(function($id) use (&$nodes) {return $nodes[$id] ?? null;},$e['nodes']));
            if (!$coords) continue;
            $point = [array_sum(array_column($coords,0))/count($coords),array_sum(array_column($coords,1))/count($coords)];
        } else continue;
        $street = trim(($t['addr:housenumber'] ?? '').' '.($t['addr:street'] ?? ''));
        $city = $t['addr:city'] ?? '';
        $places[] = ['lat'=>$point[0],'lon'=>$point[1],'business_key'=>'osm:'.$e['type'].':'.$e['id'],
            'name'=>$t['name'],'address'=>implode(', ',array_filter([$street,$city])),'city'=>$city,
            'street'=>$street,'phone'=>$t['phone'] ?? ($t['contact:phone'] ?? ''),'category'=>$kind];
    }
    usort($places,function($a,$b) use ($origin) {return IsolexMining::distance($origin,$a) <=> IsolexMining::distance($origin,$b);});
    return $places;
}
try {
    $input = json_decode(stream_get_contents(STDIN), true);
    $origin = $input['origin'] ?? null;
    if (!$origin) {
        $origin = IsolexMining::geocode($input['location']);
    }
    $origin = IsolexMining::location($origin['lat'], $origin['lon']);
    $radius = $input['radius'];
    $places = $input['places'] ?? null;
    $discover = $places === null;
    if ($discover) {
        try { $places = nearbyBusinesses($origin,$radius,$input['category']); }
        catch (Throwable $e) { $places = []; }
    }
    // The CRM's existing records and opt-outs are suppression-only. Never return CRM records.
    require_once 'config.inc.php';
    require_once 'includes/main/WebUI.php';
    $adb = PearDatabase::getInstance();
    $blocked = array_merge(IsolexMining::crmIndex(), $input['recent']);
    $chosen = [];
    $select = function($places) use (&$chosen,$origin,$radius,$blocked) {
    foreach ($places as $place) {
        if (IsolexMining::distance($origin, $place) > $radius * 1609.344) continue;
        if (IsolexMining::matchCRM($place, $blocked) || IsolexMining::matchCRM($place, $chosen)) continue;
        unset($place['visited']);
        $chosen[] = $place;
        if (count($chosen) === 10) break;
    }
    };
    $select($places);
    if ($discover && count($chosen) < 10) {
        try { $select(IsolexMining::discover($origin,$radius,$input['category'])); }
        catch (Throwable $e) { if (!$chosen) throw $e; }
    }
    if (!$chosen) throw new DomainException('No eligible stops. Try a wider radius or a shorter repeat interval.');
    $route = IsolexMining::optimize($origin, $chosen, $input['loop']);
    echo json_encode(['route' => $route, 'origin' => $origin], JSON_THROW_ON_ERROR);
} catch (Throwable $e) {
    $allowed = ['No eligible stops.', 'Location not found.', 'Some businesses cannot', 'Please wait a moment', 'A map lookup is already running'];
    $message = 'Map lookup is unavailable. Please try again shortly.';
    foreach ($allowed as $prefix) if (strpos($e->getMessage(), $prefix) === 0) $message = $e->getMessage();
    echo json_encode(['error' => $message]);
}
