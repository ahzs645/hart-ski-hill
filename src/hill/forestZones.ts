/**
 * What a hill's trees are: the species shares of each forest a hill can stand in, and which species one tree is. The
 * survey gives a tree's place and height, not its species, so these are shares, drawn by a fixed roll for each tree.
 * It is decided once, when the hill is read (`HillTree.species`), so every picture of the hill has the same tree in
 * the same place. A hill names its forest in its package (`hill.json`, `forest.zone`). Numbers only: no DOM, no three.js.
 */

/** A biogeoclimatic zone a hill can stand in. */
export type ForestZone = 'SBS' | 'ICH';

export type TreeSpecies =
  | 'spruce'
  | 'fir'
  | 'pine'
  | 'douglasFir'
  | 'birch'
  | 'westernRedcedar'
  | 'hemlock'
  | 'westernLarch';

export type SpeciesShare = readonly [TreeSpecies, number];
/** The trees below a height (metres), and whether they are young: crowns to the ground. */
export interface SizeClass {
  readonly below: number;
  readonly young?: true;
  readonly species: readonly SpeciesShare[];
}

/**
 * `SBS`, the Sub-Boreal Spruce zone round Prince George: hybrid white spruce and subalpine fir lead, lodgepole pine on
 * drier ground, some Douglas-fir among the tallest on warm slopes, paper birch scattered (after PGMaps' regional mix
 * for the area: spruce 37%, fir 17%, aspen 21%, birch 13%, Douglas-fir 6%, pine 6%). Two departures, both for a ski
 * hill in winter: trembling aspen is left out, as the engines that also draw the ride show it in leaf, and birch is
 * held to a few in a hundred. Short trees are regeneration under the canopy, shade-tolerant fir and spruce.
 *
 * `ICH`, the Interior Cedar–Hemlock zone of the Columbia Mountains, as a reading of the zone, not surveyed: western
 * redcedar and western hemlock lead the tall forest, with Engelmann spruce and subalpine fir, which take over towards
 * the subalpine (ESSF) above, so they lead the short and young trees here; Douglas-fir and western larch on warm
 * slopes, birch a few in a hundred.
 */
export const FOREST_ZONES: Readonly<Record<ForestZone, readonly SizeClass[]>> = {
  SBS: [
    { below: 5, young: true, species: [['fir', 0.6], ['spruce', 0.4]] },
    { below: 15, species: [['fir', 0.4], ['spruce', 0.4], ['pine', 0.12], ['birch', 0.08]] },
    { below: Infinity, species: [['spruce', 0.55], ['fir', 0.2], ['pine', 0.15], ['douglasFir', 0.05], ['birch', 0.05]] },
  ],
  ICH: [
    { below: 5, young: true, species: [['fir', 0.5], ['spruce', 0.3], ['hemlock', 0.2]] },
    { below: 15, species: [['fir', 0.3], ['spruce', 0.25], ['hemlock', 0.25], ['westernRedcedar', 0.15], ['birch', 0.05]] },
    {
      below: Infinity,
      species: [
        ['westernRedcedar', 0.3], ['hemlock', 0.3], ['spruce', 0.2], ['fir', 0.1], ['douglasFir', 0.05], ['westernLarch', 0.03],
        ['birch', 0.02],
      ],
    },
  ],
};

/** The forest of a package that names none. */
export const DEFAULT_ZONE: ForestZone = 'SBS';

/** The size class a tree of this height falls in. */
export function sizeClass(zone: ForestZone, heightM: number): SizeClass {
  const classes = FOREST_ZONES[zone];
  return classes.find((size) => heightM < size.below) ?? classes[classes.length - 1];
}

/** The species and form of a tree of a surveyed height, by its roll (0 to 1). */
export function treeSpecies(zone: ForestZone, heightM: number, roll: number): { species: TreeSpecies; young: boolean } {
  const { species: shares, young = false } = sizeClass(zone, heightM);
  let left = roll;
  for (const [species, share] of shares) {
    left -= share;
    if (left < 0) return { species, young };
  }
  return { species: shares[shares.length - 1][0], young };
}

/** A fixed roll, 0 to 1, for a place on the hill: a tree keeps it whatever list it is read from. */
export function placeRoll(x: number, z: number): number {
  let h = Math.imul(Math.round(x * 20) | 0, 0x9e3779b1) ^ Math.imul(Math.round(z * 20) | 0, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
