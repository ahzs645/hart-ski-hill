# Notices

Parts of this project are ported from, or written after, another project under the MIT licence. Each file that holds such work says so at its top.

## Revelstoke ski hikes

The access paths in `runs.geojson` derive from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0. Extracted 27 December 2026 using the package bounds. Rebuild with `scripts/build-hill.mjs` and an OSM map extract.

## Troll Resort data

- Runs, lifts, roads and buildings © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL 1.0. The model outline is derived from the trails.
- Terrain from Natural Resources Canada’s [MRDEM](https://open.canada.ca/data/en/dataset/18752265-bda3-498c-a4ba-9dfe68cb98da), Open Government Licence – Canada.
- Meta and World Resources Institute, 2026. [Version 2 High Resolution Canopy Height Maps (CHMv2)](https://registry.opendata.aws/dataforgood-fb-forestsv2/), accessed 27 December 2026. Source imagery © 2016 Vantor. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Resampled and processed into canopy cover and estimated treetops.

## Soft powder recordings

`src/game/powder.mp3` contains edited excerpts of four [CC0 recordings](https://creativecommons.org/publicdomain/zero/1.0/) from Freesound. The clips are filtered, layered and looped for the ride. Their file names below are the inputs to `scripts/powder-sound.py`.

- `alpine.mp3` — [Alpine ski POV by Lydmakeren](https://freesound.org/people/Lydmakeren/sounds/567839/)
- `glide.mp3` — [Snowboard Slide Loop 02 by Nox_Sound](https://freesound.org/people/Nox_Sound/sounds/612664/)
- `crunch.mp3` — [Footsteps in Deep Snow by Kinoton](https://freesound.org/people/Kinoton/sounds/419708/)
- `pines.mp3` — [Wind in pine trees by barkenov](https://freesound.org/people/barkenov/sounds/406819/)

## Cold Smoke

https://github.com/huiskylabs/cold-smoke. Copyright (c) 2026 Huisky. MIT licence, in full below.

| Here | From Cold Smoke | What |
| --- | --- | --- |
| `src/game/coldSmokeSound.ts`, `src/game/snowSound.ts`, `src/game/audio.ts`, `src/game/rideView.ts` | `src/18_sound.js`, `src/00_util.js` | The Web Audio instrument, source buffers, seeded math, frame response, cues, mixer and limiter. The TypeScript port uses the default wind and takes its inputs from this ride. |
| `src/game/snowThrown.ts`, `src/game/world/sprayPuffs.ts` | `src/10_spray.js`, `src/10b_grains.js` | Written after: the fine part, the grains and the crystals of thrown snow, and how the sheet goes with the turn and the snow |
| `src/game/riding.ts` | `src/07_game.js` | Handling ideas include late edge bite, driving through a turn, timed leg extension along the snow normal, automatic release at a lip and dragging branches. |
| `src/game/figure/sdf.ts` | `src/06_sdfmesh.js`, `src/08_skier.js` (`buildBody`) | Ported and cut down: distance-field shapes and the surface-nets mesher |
| `src/game/figure/skeleton.ts` | `src/08_skier.js` (`half`, `knee`) | Written after: half-way bones at the joints, the shin held square in its boot |
| `src/game/figure/clothes.ts` | `src/08_skier.js` (`buildBody`) | Written after: the body's make-up of soft shapes, with other measurements |
| `src/game/figure/gear.ts` | `src/08_skier.js` (`rFoot`) | Written after: the make-up of boots and bindings |
| `src/game/figure/pose.ts` | `src/08_skier.js` (`solve`), `src/08a_board.js` (lines 1-136) | Written after: the hips over a flexed boot, the line of balance on a board's edge |
| `src/game/figure/motion.ts` | `src/07_game.js` (`spring`), `src/08_skier.js` (`ez`) | Ported: critically damped springs |

Nothing is taken from its motion-capture, video-derived or AI-made data, its board styles, or its character's outfit.

```
MIT License

Copyright (c) 2026 Huisky

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## First Tracks

https://github.com/RWitzner/first-tracks-ski-film. Copyright (c) 2026 Robin Witzner. MIT licence, in full below.

| Here | From First Tracks | What |
| --- | --- | --- |
| `src/game/firstPerson.ts` | `src/film/rig.py` (`lookout`) | Written after: a head that lays over late, looks ahead and nods at a landing, and the nod's numbers |
| `src/game/powderSink.ts` | `src/film/ride.py` (`deq`) | Ported: how deep the gear settles at a speed |
| `src/game/autopilot.ts` | `src/film/ride.py` (the turn plan, `skid`) | Written after: turns no two of which are alike, and speed lost in short checks |
| `src/game/powderSound.ts` | `src/audio/forest.py` | Written after: a few short echoes off the trunks, and snow coming off a tree |
| `src/game/breath.mp3` | `src/audio/body.py` (`one_breath`) | Three breaths rendered with it, unchanged but for their format. They are synthesized there, not recorded. |

```
MIT License

Copyright (c) 2026 Robin Witzner

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Bright Star Catalogue

`src/game/world/starTable.ts` holds the places, brightness and colour of 1,267 stars (to magnitude 4.8) from the *Bright Star Catalogue, 5th Revised Ed. (Preliminary Version)*, D. Hoffleit and W. H. Warren Jr., 1991, catalogue V/50 of the CDS, Strasbourg.
