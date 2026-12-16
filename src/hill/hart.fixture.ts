/** Hart Highlands read from disk, for tests. */

import { readFileSync } from 'node:fs';
import { buildHill, type Hill } from './loadHill';
import type { HillMeta } from './types';

const file = (name: string) => new URL(`../../public/hills/hart-highlands/${name}`, import.meta.url);
const json = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'));
const buffer = (name: string): ArrayBuffer => {
  const bytes = readFileSync(file(name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

export function loadHart(): Hill {
  const meta = json('hill.json') as HillMeta;
  return buildHill({
    meta,
    terrainBuffer: buffer(meta.terrain.file),
    runsGeo: json(meta.runs.file),
    liftsGeo: json(meta.lifts.file),
    boundaryGeo: json(meta.boundary!.file),
    forestGeo: json(meta.forest!.file),
    buildingsGeo: meta.buildings ? json(meta.buildings.file) : null,
    roadsGeo: meta.roads ? json(meta.roads.file) : null,
    surroundingsBuffer: buffer(meta.surroundings!.file),
    treesBuffer: buffer(meta.trees!.file),
  });
}
