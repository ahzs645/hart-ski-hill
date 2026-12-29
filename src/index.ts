/**
 * What another app imports: the hill, its router and the trail map. The page that shows them
 * brings its own buttons, lists and legend. Import `map.css` with the map. The ride is apart,
 * in `game/rideView.ts` with `ride.css`, because it brings three.js.
 */

export { difficultyStyle } from './hill/format';
export { FOREST_ZONES, type ForestZone, type TreeSpecies } from './hill/forestZones';
export { loadHill, type Hill } from './hill/loadHill';
export { groupedRuns, hillPlaces, rideAlongRoute, rideFromLift, rideFromRun, type Place } from './hill/places';
export { SkiRouter, type RouteStep, type SkiRoute } from './hill/router';
export { LiftLine } from './game/world/lifts/liftLine';
export type { HillFeature, LiftInfo, RunInfo, Vec2 } from './hill/types';
export { LIFT_COLOR, pointAlong, ROUTE_COLOR } from './map/mapRenderer';
export { SkiMapView } from './map/mapView';
export { standingTrees } from './map/standingTree';
