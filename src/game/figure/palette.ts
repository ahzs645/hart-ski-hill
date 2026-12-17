/** Every colour the rider wears or rides on, in one place: another outfit is another table. */

import * as THREE from 'three';

export const OUTFIT = {
  jacket: '#1d6f78',
  trim: '#e9dcc3',
  zip: '#12343b',
  trousers: '#8d7a63',
  trousersDark: '#6b5b49',
  gaiter: '#173f4a',
  skin: '#c98f6c',
  hat: '#d9662f',
  hatFold: '#e9dcc3',
  goggleFrame: '#17191e',
  lens: '#f08a3c',
  glove: '#c4562f',
  glovePalm: '#5a2d20',
  pack: '#d9662f',
  packDark: '#a3431c',
  webbing: '#22252b',
  boot: '#22242a',
  bootLight: '#4c525c',
  buckle: '#b9bec6',
  deck: '#e2a33b',
  deckStripe: '#1d4752',
  base: '#20242a',
  edge: '#9aa1a9',
  binding: '#191b20',
  pole: '#3a3f47',
  suit: '#d9662f',
} as const;

export type Cloth = keyof typeof OUTFIT;
export type Rgb = readonly [number, number, number];

const linear = new Map<string, Rgb>();

/** A colour of the outfit as linear red, green and blue, made lighter or darker by `shade`. */
export function rgb(name: Cloth, shade = 1): Rgb {
  let c = linear.get(name);
  if (!c) {
    const { r, g, b } = new THREE.Color(OUTFIT[name]);
    linear.set(name, (c = [r, g, b]));
  }
  return shade === 1 ? c : [Math.min(1, c[0] * shade), Math.min(1, c[1] * shade), Math.min(1, c[2] * shade)];
}
