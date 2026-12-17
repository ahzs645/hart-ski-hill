/** Any hill package under public/hills read from disk, for tests. */

import { readFileSync } from 'node:fs';
import { buildHill, type Hill } from './loadHill';
import type { HillMeta } from './types';

export function loadPackage(id: string): Hill {
  const file = (name: string) => new URL(`../../public/hills/${id}/${name}`, import.meta.url);
  const json = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'));
  const buffer = (name: string): ArrayBuffer => {
    const bytes = readFileSync(file(name));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  };
  const meta = json('hill.json') as HillMeta;
  return buildHill({
    meta,
    terrainBuffer: buffer(meta.terrain.file),
    runsGeo: json(meta.runs.file),
    liftsGeo: json(meta.lifts.file),
    boundaryGeo: meta.boundary ? json(meta.boundary.file) : null,
    forestGeo: meta.forest ? json(meta.forest.file) : null,
    buildingsGeo: meta.buildings ? json(meta.buildings.file) : null,
    roadsGeo: meta.roads ? json(meta.roads.file) : null,
    areasGeo: meta.areas ? json(meta.areas.file) : null,
    surroundingsBuffer: meta.surroundings ? buffer(meta.surroundings.file) : null,
    treesBuffer: meta.trees ? buffer(meta.trees.file) : null,
    neighbourhood: meta.neighbourhood ? json(meta.neighbourhood.file) : null,
  });
}
