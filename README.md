# Hart Ski Hill

A self-contained ski-hill web app: an interactive winter trail map, a ski router, terrain metadata, and a rideable 3D ski hill. **Hart Highlands Ski Hill** in Prince George, British Columbia is the first hill package.

Built with Vite + TypeScript + three.js. No backend, and nothing fetched beyond the hill package's own static files.

## Quick start

```bash
npm install
npm run dev        # local dev server (Vite)
npm run build      # typecheck + production build into dist/
npm run preview    # serve the production build
npm test           # unit tests (Vitest)
npm run typecheck  # tsc --noEmit
npm run smoke      # browser smoke test against dist/ (build first)
npm run check      # typecheck + unit tests + build + smoke
```

The site uses a relative base (`./`) and resolves every hill file from `import.meta.env.BASE_URL`, so `dist/` can be hosted at a domain root or any sub-path.

## What is in the app

### Trail map

- 2D canvas trail map on a winter map drawn from the hill's own data (`src/map/winterBasemap.ts`): shaded LiDAR ground with 5 m contours, every tree found in the LiDAR, and OpenStreetMap roads and houses. It reaches past the hill on every side, so no view runs off its edge.
- Runs in their difficulty colour on white groomed snow at the width the ride uses, with arrows downhill; lifts as a solid red line with a bar at each tower, filled where you board and open where you get off; the planned route in violet. Names move along their line rather than cover each other.
- Pan, wheel zoom, double-click to fit, zoom controls, hover tooltips and click-to-select features.
- Sidebar feature browser for every run and lift, with a detail card on selection.
- Layer toggles for runs, lifts, labels, boundary, forest and buildings/roads.
- **Ski map support**: if a hill package declares a `skimap` image in `hill.json`, the map background can be switched to it. Without one the choice is not shown.

### Ski router

- The default trip joins the highest unloading station to the lowest loading station. Each named piste has one highest start and lowest finish across its ways. Unnamed ways remain separate. Ride geometry and ratings still belong to each section.
- The directed graph follows downhill runs, lift rides between stations and mapped ski hikes on foot. The piste collection carries these paths separately in its optional `hikes` member. The builder excludes backcountry hikes and checks the boundary. Check local rules and conditions before any trip.
- A short straight transfer at a trail end or station is labelled as unmapped. The router allows at most 45 m between trails or 60 m at a lift, with at most 5 m rise or 15 m drop. It penalizes transfers when searching and omits that penalty from displayed travel time. A missing link stays disconnected.
- Travel times are estimates. The profile follows the full route, including transfers. A 3D ride starts at the first run or lift. There is no walking simulation.

### 3D ride

- **Real ground to the horizon**: the hill's 2 m terrain, joined without a step to a 16 m grid of the 5.7 km around it, with 29,444 trees, 675 houses and the roads in a 2.4 km square. Trees stand where NRCan's LiDAR surface shows their tops (`scripts/treetops.py`); heights above 8 m are drawn at half, because the models look coarse when stretched and tall trees would shade whole runs. What each tree is comes from the hill's forest (_Trees and species_, below).
- **Snow**: grooves that follow each run, powder beside them, and the marks the rider leaves. Runs are marked by poles in their difficulty colour.
- **Light**: one low sun with live shadows near the rider and baked ones beyond, haze that takes the colour of the sky behind it, sun rays, glow, contact shading and a light colour grade. The sun's bearing is chosen for the look and is further north than a real ski-season sun.
- **Light and weather on demand** (`RideConditions`, `world/atmosphere.ts`): a host can put the sun anywhere, below the horizon included, give the colour of the sun's and the sky's light, and choose clear, overcast, rain or snow, the cloud and the visibility. The sky dome, the haze, the lights and the long baked shadows (baked again for each sun) all follow; dusk is dark; at night a moon (`RideConditions.moon`: its place and strength) takes over as the sun goes down, a dim cool light that casts the shadows (the long baked ones again for it), with the exposure opened a little as an eye adapts, so the snow reads a soft blue-grey against dark trees and the run stays rideable; cloud hides and dims it. Overcast is soft, without hard shadows; snow and rain fall round the eye, still visible by night. A change takes effect at the next picture without starting anything again. The ride's own conditions (`RIDE_CONDITIONS`) are the look above, unchanged.
- **Rider**: a person in clothes that bend and crease with the body, on a snowboard, or on skis (`Z`, remembered between visits), who carves, slides, ploughs, pushes, spins, grabs, rides backwards and falls.
- **Adaptive graphics.** The built-in phone renderer starts at 1.5× resolution and measures frame intervals during play. Five smooth seconds earn a step up. Two slow seconds, or one very slow second, cost a step. It waits 12 seconds before retrying an expensive setting and 45 seconds if it fails again soon. The seven settings in `src/game/rideQuality.ts` span 1× to 2.5×, capped by the display density and 2.25 million pixels. They adjust tree distance, live shadows and contact shading. At the lowest setting the renderer also skips glow and rays and draws less snow mist. The simulation, controls and hill data stay the same. Desktop still lowers resolution and then disables contact shading when frames take over 22 ms.
- **Board and skis ride differently** (`riding.ts`). The gear points one way and the rider moves another, and the edges turn the second towards the first. A board slides sideways to a stop, on its heels or on its toes when steered right; it is slower from edge to edge, can catch an edge, and pushes along the flat with one foot. Skis snowplough, or stop sideways when steered at speed; they turn tighter and push harder, with both poles, and touch a pole at each change of edge. The edges bite a moment after the body goes over, later in soft snow, and letting go takes half as long. Brake pressed once a turn is under way drives the edges over for about a second, a deeper and tighter arc, then brakes. `Shift` on the snow turns either one backwards (switch).
- **Difficulty you can feel** (`hill/grooming.ts`): harder runs are narrower and firmer, so they hold an edge less and take longer to stop on. On firm snow above about 60 km/h, throwing a board from one edge to the other catches it. Widths and firmness are this game's reading of the difficulty, not survey data. Moguls appear only on a run whose data says it has them; no Hart run does.
- **In the air**: the rider leaves the snow by themself where it drops away fast enough. `A`/`D` spin, and letting go finishes the turn. 180s, 360s and more score, with `+100` for a grab. Landing sideways or too hard is a fall, as is hitting a tree fast; a hard landing that is ridden out costs speed. Branches brushed on the way past drag on the rider and drop their snow. A long flight plays a little slower until the landing is near. **Falls** can be turned off in the pause panel.
- **Terrain Park**: three rails to slide (steer to turn across them) and two jumps. The map says only that there is a park; its rails and jumps are made up.
- **Snow in the air** (`snowThrown.ts`, `world/sprayPuffs.ts`): a cloud that hangs behind, grains that fly on and crystals that flash, thrown as a low fan off a groomed run and a wall off powder, more the harder the turn; round a landing; off a pole, a brushed branch and a tree passed fast; the rider's breath when slow, and glitter in clear air by day. It glows against the sun and thins between the eye and the rider.
- **Thrown snow has weight and air in it**: powder comes up with clods that tumble down where they were cut, and the cloud over them rolls with the air it is thrown into (`rolls` in `world/sprayPuffs.ts`).
- **Sinking in** (`powderSink.ts`): off a groomed run the figure stands up to its shins in the snow, deeper the slower, on skis more than on a board, and further down at a landing. Only the figure is lowered. The ride goes over the snow as before, so times still compare.
- **Branches stay bare** (`bareCrowns.ts`, `RideRenderer.setBare`): a tree keeps none of the snow knocked off it. The rider's shoulders clear the lower branches, a crash most of the tree, a gust about half. It lasts until the next start, and a replay shows each tree as it was then. A picture is given the 32 nearest.
- **First person** (`firstPerson.ts`): the eye is on the figure's own head. It lays over late in a turn, looks ahead into it, follows the slope, nods at a landing and flinches from a branch. The rider's hands are in the picture, and one comes up for each pole plant. With reduced motion asked for, the view stays level and does not nod.
- **Snow on the goggles** (`gogglesSnow.ts`): a hard landing, a fall, a branch or the rider's own spray leaves some on the lens, in first person only. It melts and runs down in a few seconds. It is drawn over the picture, so a saved picture or clip has none.
- **Watching** (`RideStartOptions.watch`; `autopilot.ts`): the rider goes down a run, or along a planned route and up its lifts, by themselves, with uneven turns and short checks of speed. They ride by the same controls and physics as a player. Steering, jumping or any ability takes over. A run begun this way is not timed.
- Boost meter, off-piste drag, and trees that dissolve when they come between the camera and the rider.
- **Touch**: the left thumb steers from wherever it lands, up to tuck and down to brake. The right has Jump (tap or hold and release), Boost, and Switch, which becomes Grab in the air. A button appears at the bottom of a lift. The layout follows the last input used, and works upright and sideways. There is no gamepad support.
- **Jump.** Tap `Space` or Jump for a hop. Hold to crouch and fill the ring, then release. Full charge takes 0.65 seconds. The legs extend over 70–140 ms along the slope normal. A loaded turn adds up to 30% more push, and a board has more spring than skis. Keep holding through a lip to time the push automatically. **Grab** with `Shift`/`J`/`K` in the air.
- **Wing** (`G` or tap **Wing**). Launch from the snow or open in the air at your current speed. Bank with `A` and `D`. Dive with `W` to build speed, then pull back with `S` just above the snow to soften the landing. On touch, move the stick left or right, up to dive and down to flare. A steep bank costs height and a flare loses lift as you slow. The canopy stays open until you land, fold it with `G` or switch to the suit. It takes ten seconds to recharge after folding.
- **Suit** (`F`) uses the same steering, dive and flare controls. It needs more speed to carry the rider and has less drag. Only one of the two wings can be active at a time. **Drink** (`Q`) gives a speed burst and refills boost.
- **Ride School** on first entry: one small line that names the next thing to try (steer, jump, tuck), in keys or thumbs, until each is done or it is closed. A rider left standing on the flat is told how to push off instead (`rideSchool.ts`).
- `V` look back, `L` ride the nearest lift to the top (press again, or `Space`, to leave a drag lift or a carpet where you are; on a chair or in a cabin `L` goes straight to the top), `X` lie down to rest, `H` hide/show the HUD, `C` cycle the cameras (chase, wide, low, side, front, first person), drag to look around (it comes back by itself), `R` respawn, `Esc` or the pause button pauses.
- **Pause panel** (pause pill or `Esc`): freezes the timer and simulation, shows all controls and buttons for respawn, camera, sound, tuner and trail map. A ride pauses when its window is left, and picks up gently.
- **Tuner** (`T`): live sliders for gravity, drag, turning and boost strength.
- **Replay** (`P`; `recording.ts`, `replayBar.ts`): the last five minutes of riding, from the run's finish card or at any time. Drag along it, play it at ¼, ½, 1 or 2 times (`↑`/`↓`), step 2 s (`←`/`→`), hold it still (`Space`), and change camera (`C`): beside the run (shots from places along it that follow with their lens), round the rider, or any of the ride's own. The wind, the lifts, the snow and the sound are those of the run.
- **Photo** (`O`; `photoCamera.ts`, `photoBar.ts`): stops the ride or the replay and lets the camera go: drag or pinch, the wheel, `W` `A` `S` `D` `Q` `E`, and a lens from 12° to 90°. **Save picture** (`Space`) writes a PNG with the data's credit on it, up to 3,840 pixels wide in the ride's own picture.
- **Clip** (`Y`): records the 3D canvas to a downloadable WebM (15 s at most).
- **Times** (`runTimes.ts`, `timesBoard.ts`): a run is timed from its top gate to its foot when it is ridden end to end on the snow; a lift, a respawn or a change of gear gives it up, and straying far or long from the run does too; no best is kept while the tuner is changed. The best for each run, on skis and on a board apart, is kept in this browser with its times on the way down, so the gap to it shows as you ride. A card at the foot gives the time, the place and the top speed; the pause panel lists them all.
- **Headlamp** (`I`; `world/headlamp.ts`): comes on by itself when the sun is 2° down or lower, and lights the snow, the trees and the flakes in its beam. Off or on by hand, it stays as set.
- **Lights on the hill** (`world/nightPlan.ts`, `nightLights.ts`, `nightParts.ts`): after dark lift stations and houses are lit, and lamp posts stand along lit runs with their light on the snow. A host chooses which runs with `RideDress.floodlights`: those marked as lit (`RunInfo.lit`, the default), every groomed one, or none. A host that knows where a hill's own posts stand gives them as `Hill.lampPosts`, and then only those are drawn unless every groomed run is asked for; each is turned to the nearest run, as no source says which way it points. Otherwise their places are the game's own. The nearest lamps also light the trees and the rider.
- **Other people** (`world/others.ts`, `otherPeople.ts`, `figure/otherFigures.ts`): made-up skiers and snowboarders come down the runs, ride the T-bars, chairs and carpets and wait at the foot of the lifts. `RideDress.others` is `some` (the default), `many` or `none`. Where each is depends only on the ride's clock, so a host's own renderer draws the same ones (`OtherPeopleParts`). They step aside from the rider and cannot be run into.
- **Cabins**: `RideDress.cabin` (`classic` or `panorama`) and `cabinPaint` say how gondola cabins look, at the start (`RideView`'s options) or as it runs (`setDress`).
- **Stars** (`world/nightSky.ts`, `world/stars.ts`): the 1,267 stars you can see, where they stand over the hill at that hour, when a host gives `RideConditions.stars`; cloud hides them.
- **Wind** (`breeze.ts`): one wind for the falling snow, the snow thrown up, the sound and the trees, which let their snow down in a gust. It moves nothing that matters to the ride.
- **Trees.** Brush a branch to hear the needles rustle on that side. A trunk gives a wooden knock or a sharp crack followed by falling snow. The sound depends on how fast you hit the trunk head-on, how much you glance off it and whether the tree is bare. Even with falls turned off you hear the impact. The replay keeps the force and direction of each hit.
- **Sound.** Press `U` to mute everything. Switch **Wind** off in the pause panel to keep hearing the snow. The browser remembers that choice. The [soft powder recordings](NOTICE.md) follow speed, edge angle, load and sideways slip. The wind of going fast fades in between 25 and 50 km/h, eases off in a turn and swells in flight. Below that, and on a lift, the hill's own air is heard, louder in bad weather. Among trees it blows less, the branches sigh, and the trunks send a little of the skiing back. A tree that a gust shakes is heard letting its snow go. The rider breathes harder the harder they work (`breath.ts`), holds it in the air and lets it go at the landing. After a deep landing everything but that breath is dull for a second. Hard landings sound louder and deeper. Longer flights add more snow spray on touchdown. The recordings share Cold Smoke’s mixer with the tree and other cues. Its synthesis is the fallback when MP3 decoding is unavailable. Pausing or leaving the window fades the sound out. Music plays if you add some (below).
- The ride fills the window; the page header and sidebar return with the trail map (`M`, or the map button in the run pill). Top left: pause, run, respawn and map. Top centre: timer. Top right: a round minimap of the same winter map, with the way ahead always up, N just inside its rim, and a red sign towards the nearest lift when none is on it. Bottom left: boost, speed and Wing; Suit, Drink and the score appear only when they apply. Altitude and drop are in the pause panel.
- Default spawn is **Terrain Park**, or on a hill without one the longest easy run that starts on a slope, so nobody opens the ride standing on a flat (`firstRun.ts`); also starts from a selected run in the trail map ("Ride this run in 3D"), or the planned route ("Ride this route in 3D") with the route shown on the terrain and minimap. A planned ride starts at its route's first run or lift, facing along it. `rideFromLift` starts at the bottom of a lift, waiting for the next chair, cabin or bar (`RideStartOptions.liftId`).

### Terrain metadata

Displayed in the sidebar and stored in the hill package:

- Vertical drop, summit/base elevation, area, piste length, longest run, run difficulty mix and lift counts.
- Heightfield grid size, pixel size, extent, encoding, UTM zone/origin, WGS 84 bounds, centre, elevation range, mean slope, 95th-percentile steepest slope and surrounding building/road counts.
- Data source attribution and licences.

## Repository layout

```
index.html                 entry HTML shell
src/
  main.ts                  boots the app, loads the hill package, shows loading/error states
  ui/app.ts                app shell: trail map, route planner, metadata, layers, tabs, ride launch
  index.ts                 what another app imports
  styles.css               the app around the map and the ride
  map.css, ride.css        the trail map's canvas; the ride and its HUD
  hill/
    types.ts               hill.json and GeoJSON-derived data types
    projection.ts          WGS 84 ↔ local metres via hill-local UTM coordinates
    grooming.ts            how wide and firm each difficulty is
    format.ts              difficulty/lift labels, colours, distance/time formatters
    loadHill.ts            fetches a hill package and builds the runtime Hill model
    places.ts              where routes and rides start and end
    forestZones.ts         the species of each forest zone, and which one a tree is
    router.ts              SkiRouter graph, Dijkstra route solver, steps and elevation profile
    *.test.ts              projection and router tests
  terrain/
    terrain.ts             Int16 decimetre heightfield decoding, bilinear sampling, slope/normals
    surroundings.ts        the land around a hill: coarse ground and canopy, trees, and the seam
    terrain.test.ts
  map/
    winterBasemap.ts       the winter map: shaded ground, contours, trees, roads, houses
    standingTree.ts        one tree as the map draws it
    mapRenderer.ts         2D renderer: winter map or ski map image, runs, lifts,
                           boundary, labels, route, pins, player, scale bar, hit testing
    mapView.ts             interactive pan/zoom/click/hover canvas controller
  game/
    rideView.ts            the ride: abilities, scoring, lift rides, replay, clip, tuner,
                           Ride School, cameras, HUD, minimap (no three.js of its own)
    firstPerson.ts         where the rider's own eyes are and look (no drawing)
    gogglesSnow.ts         snow on the goggles: where each fleck is, and the pane they are painted on
    powderSink.ts          how deep the rider sinks in soft snow (no drawing)
    bareCrowns.ts          which trees have lost their snow, and when (no drawing)
    autopilot.ts           the rider with nobody at the controls (no drawing)
    breath.ts              how hard the rider works and breathes (no drawing)
    firstRun.ts            the run a ride opens on when nobody chose one
    rideSchool.ts          Ride School's tips, and which to show
    rideRenderer.ts        what the ride asks of whatever draws it, in plain numbers, and its light and
                           weather (`RideConditions`, `RIDE_CONDITIONS`)
    rideParts.ts           the ride's own things as numbers, for an engine with no WebGL context:
                           scenery meshes, the rider posed headless, the spray (no drawing)
    riding.ts              how a board and skis move: edges, slides, air, rails, falls (no drawing)
    controls.ts            keys and thumbs, as one set of inputs
    liftRide.ts            the rider on a lift: waiting, seated or towed, and set down at the top (no drawing)
    rider.ts               the rider on the snow: the figure, tilted, leaned and turned by the ride's state
    figure/                the figure itself: skeleton.ts (bones, limbs that reach a point), pose.ts (the stance
                           for each state, by rule), motion.ts (springs between stances), clothes.ts (one
                           skinned mesh, cut from sdf.ts shapes), gear.ts and solid.ts (boots, board, skis,
                           poles, hat, goggles, pack), canopy.ts (Wing, Suit), palette.ts
    world/                 the ride's own picture (rideStage.ts) and its parts: ground, jumps and
                           moguls, snow shader, run field, what the rider feels of it all
                           (rideGround.ts), tracks, spray (sprayPuffs.ts moves it), forest, village, hill furniture (furniture.ts), light and its
                           conditions (atmosphere.ts), falling snow and rain (precipitation.ts), sky,
                           baked shadows, the trees (ownTrees.ts), and the image finishing (post.ts)
    world/lifts/           the lifts: liftLine.ts (towers, hanging ropes and where each carrier is at a
                           time, as numbers), shapes.ts and lettering.ts (solids in vertex colours), towers.ts,
                           terminals.ts, models.ts (chairs, cabins, bars), carriers.ts (the moving ones)
    audio.ts               boost and cues made with Web Audio; music if there is any
    snowThrown.ts          what the rider throws into the air, and when (no drawing)
    coldSmokeSound.ts      Cold Smoke’s Web Audio instrument and mixer (see NOTICE.md)
    snowSound.ts           idle buffer preparation, the ride clock and extra cues for jumps and trees
    breath.mp3, breathClips.ts  three breaths, made with scripts/breath-sound.sh (see NOTICE.md)
    powderSound.ts         glide, edges, wind and landings from the bundled powder.mp3 recordings
scripts/
  hills/<id>.json          one hill's config: everything about it the scripts need (below)
  fetch_sources.py         fetches a hill's OSM and DEM extracts, as its config says, to a folder of your choice
  build-hill.mjs           builds public/hills/<id> from a config and the OSM + DEM extracts
  build_surroundings.py    adds the surrounding ground, trees, houses and roads to the package
  treetops.py              the one tree detector, which PGMaps also uses for its map's trees
  smoke.mjs                Playwright smoke test of dist/ writing screenshots to artifacts/
public/hills/hart-highlands/
  hill.json                hill metadata, terrain info, stats, attribution
  terrain.bin              Int16 little-endian heights in decimetres above baseElevation
  runs.geojson             piste lines with difficulty, length and drop properties
  lifts.geojson            lift lines with aerialway type, length and rise properties
  boundary.geojson         hill boundary polygon
  forest.geojson           forest/woodland polygons
  buildings.geojson        surrounding building footprints (optional layer)
  roads.geojson            surrounding road/track lines (optional layer)
  surroundings.bin         360 × 360 cells at 16 m: ground, tree cover, tree height
  trees.bin                29,444 trees: position, height, crown
  neighbourhood.json       houses and roads in the 2.4 km square
public/hills/revelstoke/   the same for Revelstoke Mountain Resort, a large hill (below), plus areas.geojson
```

### Using it in another app

[PGMaps](https://github.com/ahzs645/PGMaps) has this repository as a submodule and compiles its source, so `/dev/ski-hills` there shows the same trail map and ride with PGMaps' own lists, buttons and legend.

- `src/index.ts`: `loadHill(url)`, `SkiRouter`, `SkiMapView`, `hillPlaces`, `standingTrees`, `FOREST_ZONES` and the colours the map is drawn in. Import `src/map.css` with it.
- `src/game/rideView.ts` and `src/ride.css`: the ride. Apart, because it brings three.js.
- The ride is drawn through `RideRenderer` (`src/game/rideRenderer.ts`): the rider's pose, the camera, the marks in the snow and the spray, as numbers. `world/rideStage.ts` is the three.js one and the default (`createRideStage`, also exported, so a renderer of its own can fall back to it in place). One that draws trees at their surveyed height sets `fullHeightTrees` (_Trees and species_). Another app can pass its own as `new RideView(mount, hill, callbacks, { renderer })`, to draw the ride with an engine it already has; physics, controls, scoring, the minimap and the buttons stay the ride's. `RIDE_SUN` and `RIDE_LENS` are the ride's light and lens, so another picture can match them.
- The light and weather: `new RideView(…, { conditions })` to start under, `ride.setConditions(conditions)` to change them as it runs; each renderer has `setConditions`. Sun bearing (from the hill grid's north) and height, the sun's and sky's colours (linear), weather, cloud, visibility and the moon (`RideConditions`).
- What such an engine needs of the ride's own things comes from `src/game/rideParts.ts` (exported from `rideView.ts`), read out of the same builders the three.js picture uses, with no WebGL context: `rideScenery(hill, world)` (houses, lifts with their towers, stations and ropes, signs and fences, marker poles, bunting, park rails and the shaped snow of jumps and moguls, as `PlainMesh`es in the hill's frame: world matrices applied, instanced meshes kept as one mesh and their matrices, one mesh for each instance colour, material colours baked into linear vertex colours, two-sided materials as both sides, lines as thin solids), `routeMesh(line)`, `RiderFigure` (the rider's parts once, then one matrix for each part for each pose, all zeros for a part not shown or a hidden rider; the clothes and the wingsuit's cloth last, declared `reshaped`, with their vertices for each pose from `shapes()`; for an engine that cannot take new vertices, `transforms(undefined, false)` shows the clothes as stiff pieces, one for each bone, instead), `LiftCarriers` (the nearest chairs, cabins and tow bars, as parts and one matrix each a frame from `transforms(view)`, all zeros when not used; the place of each comes from the view's `clock`, so a replay shows them where they were), `SprayPuffs` (the spray's movement, which the three.js spray also uses; `live()` gives x, y, z, size and opacity for each puff in the air) and `clearTrees(hill)` (the trees clear of the runs and lifts at the height they were found; the ride draws them at `standingTrees`' height). PGMaps draws the ride with SmartImposter this way (its `docs/engine-live-scenes.md`).
- A native host takes what a page inside an app cannot do: `onControls` and `onPause` for its own buttons and pause sheet, and `onPicture(blob, name)` for photo mode's picture, which a web view cannot save.
- The ride's buttons and panels take their look from `--ride-*` names set on any element around it: `--ride-surface`, `-text`, `-soft`, `-edge`, `-well`, `-accent`, `-shadow`, `-round`, `-corner`, `-font`, and `--ride-panel-*` for the pause panel. `src/ride.css` lists them with this app's own values.

### Music and ski map images

None is included. Tracks put in `public/music/` play on the ride, and a hill can name a ski map image (`skimap`, below). Git ignores both, so that nothing without a licence is committed by accident. `npm run build` does copy them into `dist/`: never publish a build that holds a file you have no right to share.

The browser smoke test renders the wind switching off in flight, a glide and two landings of different strengths, and (`scripts/hill-sound.mjs`; `SOUND_LEVELS=1` prints the levels) the hill's air, the trees, a breath and a deep landing. It also renders the synthesized instrument. To compare the latter with the original, set `COLD_SMOKE_DIR` to a local Cold Smoke checkout when running `npm run check`. The game needs no reference checkout or network connection for sound.

The look of the ride is modelled on [Bonvo Ride](https://bonvo.ski), a commercial product. None of its code, models, images or music is here. The sound of the snow, some of the handling, and how the rider is put together (shapes, springs, boots) come from [Cold Smoke](https://github.com/huiskylabs/cold-smoke), under the MIT licence ([NOTICE.md](NOTICE.md)); its character's model and outfit, its recorded movement and its music are not here.

The address can say where to start: `?view=ride` opens the ride, `?run=<OpenStreetMap way>` the top of that run (`src/openAt.ts`), and `?hill=<id>` which package of `public/hills` this app opens (`hart-highlands` without it).

## Trees and species

The survey gives a tree's place and height, not its species. `src/hill/forestZones.ts` holds the one table of species, by zone and height, and `loadHill` gives each tree its species (`HillTree.species`, `young`) by a fixed roll of its place and its surveyed height. Every picture of the ride draws that tree as that species: at Revelstoke (`ICH`) cedar and hemlock are more than half of the trees, at Hart (`SBS`) spruce and fir lead. The shares are a reading of the zone, not a survey of the hill. A hill in another forest needs a row there and `forest.zone` in its config; no code names a hill.

The ride's own low-poly models (`world/ownTrees.ts`) are spruce, fir, pine, cedar, hemlock, a bare birch, and a narrow spire for any young conifer. Douglas-fir is drawn as the fir and western larch as the pine. Larch stands bare in winter, but it is drawn in needle.

**What stops the rider.** On the snow, a trunk has one reach (0.5 to 1.5 m, by the crown) whichever picture draws, so a run is the same ride and its time compares. In the air under the wing or the suit, a tree stops the rider up to the top the picture shows: the ride's own draws a 25 m tree 16.5 m tall, and a renderer that draws trees at their surveyed height (`RideWorld.surveyedTrees`) sets `RideRenderer.fullHeightTrees`, which is asked at every step. Its reach narrows with the crown towards the tip. A plain jump passes through trees, as it always has. A replay shows recorded moments and works nothing out again, so none of this changes one.

## Hill package format

A hill lives in `public/hills/<id>/` and is loaded by `loadHill(url)`, where `url` gives the address of each file in it. `hill.json` carries:

- `format`, `id`, `name`, `shortName?`, `region?`, `operator?`, `website?`, `wikidata?`, `center {lon, lat}`.
- `terrain`: `file`, `width`, `height`, `encoding: "int16-decimetres"`, `baseElevation` (metres), `pixelSize` (metres), `utm {zone, northern, west, north}` for the grid's north-west corner, `bounds`, and `stats`.
- `runs` / `lifts`: `{ file }` pointing at GeoJSON `LineString` collections. Runs are ordered top → bottom; lifts are ordered base → top. Optional run properties `widthM` and `moguls: true` (from OSM `width` and a mogul `piste:grooming`) override the usual width and add moguls; `gladed: true` (OSM `gladed=yes`) is a run skied among its trees, ungroomed, whose trees the ride leaves standing; `park: true` a snow park. Feature properties include `id`, `difficulty` (runs) or `aerialway` (lifts), optional `name`, `lengthM`, `dropM`/`riseM`, elevations and `osmWayId`. A lift is drawn and run by its `aerialway`: chairs and cabins hang from the rope, bars tow on the snow, a magic carpet is a belt. An app may add how it runs (`LiftInfo`: `seats`, `perHour`, `rideMinutes`, and `stations`, the outline at each end); without them it gets what is usual for its kind.
- `areas?`: `{ file }` MultiPolygon GeoJSON of glades, parks and open slopes mapped as areas (closed ways and multipolygon relations), with `id`, `osmId`, `osmType`, `kind` (`glade`, `park` or `slope`), `name` and `difficulty`. Written only when a hill has any.
- `boundary?`: `{ file }` Polygon GeoJSON.
- `forest?`: `{ file, zone? }`: Polygon GeoJSON of the woods, and the biogeoclimatic zone that says what species the hill's trees are, a name in `FOREST_ZONES` (`src/hill/forestZones.ts`: `SBS`, `ICH`; `SBS` without one, and an unknown name is refused).
- `buildings?`: `{ file }` Polygon GeoJSON with `id`, `osmWayId`, optional `name`, `building` and `heightM` properties (drawn on the 2D map and extruded as simple flat-shaded blocks in 3D).
- `roads?`: `{ file }` LineString GeoJSON with `id`, `osmWayId`, optional `name`, `highway` and `surface` properties (drawn as winter-map roads and 3D snow tracks).
- `skimap?`: optional ski map image configuration:

  ```json
  "skimap": {
    "image": "skimap.png",
    "bounds": { "west": -122.80, "south": 53.981, "east": -122.788, "north": 53.987 },
    "attribution": "Ski map © …",
    "note": "Optional note shown under the layer controls"
  }
  ```

  `image` is resolved relative to `public/hills/<id>/`. If `bounds` is omitted, the image is drawn stretched across the terrain grid extent. If the image fails to load, the map falls back to the terrain background.

- `surroundings?`: `{ file, grid, cellM, x, z }`: `grid` × `grid` cells of `cellM` from local (`x`, `z`): Int16 decimetre ground, then Uint8 cover (percent), then Uint8 mean canopy height (quarter metres). `noLidar?` gives, for each reading, the share HRDEM had no LiDAR for: there the ground is NRCan's MRDEM 30 m and the cover none.
- `trees?`: `{ file, count, x, z, spanM }` and, only when not the default, `unitM` (metres in one step of a tree's place; 0.05 unless given, so a square of up to 3,276 m; Revelstoke's 0.125 holds 8,191 m), `cellM` (the cells the trees were found in; 1 m unless given) and, when a cap applies, `found` and `most` (how many were found, and the most kept, an even thinning; never cut silently). Each tree is 6 bytes: Uint16 x and z in steps of `unitM` from (`x`, `z`), Uint8 height (1/5 m), Uint8 crown radius (1/10 m).
- `neighbourhood?`: `{ file }` JSON of houses and roads in local metres.

Terrain heights are decoded as `baseElevation + int16 / 10` with a 2D array of `width * height` little-endian values row-major from north to south. Coordinates in the runtime model are local metres: `x` east from the grid's west edge, `z` south from the grid's north edge.

### Troll Resort

Open `?hill=troll` for the trail map or `?hill=troll&run=372269279` to ride Troll’s Face.
The [OSM site](https://www.openstreetmap.org/relation/5535543) and nearby ways give 39
run segments including the snow park. The [resort’s lift list](https://www.trollresort.com/about)
confirms Red, Yellow, Silver and Black. The old Blue way is excluded. Black reaches Pinegrove
but OSM has no return runs from it. The outline encloses the model and has no patrol meaning.

[Troll’s config](scripts/hills/troll.json) uses the standard three build commands below.
With no OSM boundary way, `osm.extentMarginM` makes the fetcher store a buffered hull around
the pistes and lifts in `modelExtent`. `osm.excludeWays` lists obsolete ways.
`dem.from: "mrdem"` interpolates NRCan’s 30 m terrain to 4 m for the simulation. The 516 m
relief of the footprint differs from the resort’s published 527 m vertical.
`trees.canopy` supplies an alternative canopy height raster in metres. The same detector
finds 167,016 estimated tops in the 5.12 km square. To use a local copy of
that raster, add `--canopy /path/to/0212102303.tif` to the surroundings command (the ground
still needs a network connection).

### Adding a hill

1. Write its config and build its package (_Building a hill package_, below), or provide the files above under `public/hills/<id>/`.
2. Open it with `?hill=<id>` (`src/main.ts`), or call `loadHill` with the addresses of its files from an app of your own.
3. Every data source used has an attribution entry in `hill.json`; a config lists its own.

## Building a hill package

Everything that belongs to one hill is in its config, `scripts/hills/<id>.json`; the scripts hold nothing about any hill. Hart's is `scripts/hills/hart-highlands.json`. A config has:

| Key | What it says |
| --- | --- |
| `id`, `out` | The package's id and its folder, e.g. `public/hills/<id>` |
| `name`, `shortName`, `region`, `operator`, `website`, `wikidata` | The hill's names and facts for `hill.json`. `name`, `operator`, `website` and `wikidata` may be left out, and are then the boundary way's OpenStreetMap tags |
| `osm.boundaryWay` | The OpenStreetMap way that is the hill's boundary (`landuse=winter_sports`); the terrain grid is cut around it |
| `osm.bbox` | `{west, south, east, north}` of the OpenStreetMap extract; `osm.source` describes it in `hill.json` |
| `projection` | `{utmZone, northern}`: the UTM zone the DEM is in and the hill is laid out in |
| `dem` | `resolutionM`, the `tiles` (URLs of bare-earth GeoTIFFs in that zone) and the `bbox` to mosaic them over, and `source`, which describes them in `hill.json`; or `from: "hrdem"`, for NRCan's HRDEM 1 m ground averaged onto `resolutionM` over the `bbox` (where LiDARBC does not cover the hill) |
| `terrain` | `pixelM` (the grid's spacing, a whole number of DEM cells) and `marginM` (ground kept past the boundary) |
| `surroundings` | `spanM` and `cellM` of the land around (a square centred on the hill), and `canopyCellM`, how finely its cover is measured |
| `trees` | `spanM` of the square in which every tree is placed, at most 65,535 × `unitM`; `unitM` (0.05 unless given), `cellM` (the cells trees are found in, 1 unless given) and `most` (a cap, written into `hill.json` with the count found) |
| `forest` | `zone`: the biogeoclimatic zone the hill stands in, written into `hill.json` (_Trees and species_) |
| `attribution` | The entries for `hill.json` of the OSM and DEM sources. HRDEM's is added by `build_surroundings.py`, which reads it |
| `skimap` | Optional: a ski map image's `image`, `attribution`, `bounds` and `note`, written into `hill.json` only when the image is in the package folder. Name one only with a licence for it |

To build a hill, with the extracts kept outside the repository:

```bash
uv run scripts/fetch_sources.py <id> --dir /path/to/extracts       # osm.json and dem.tif, from the config
npm run data:hill -- <id> --osm /path/to/extracts/osm.json --dem /path/to/extracts/dem.tif
uv run scripts/build_surroundings.py <id> --osm /path/to/extracts/osm.json
```

`build-hill.mjs` writes `hill.json` from scratch and the terrain and GeoJSON files; `build_surroundings.py` then adds `surroundings.bin`, `trees.bin` and `neighbourhood.json` from NRCan's HRDEM, read over HTTP, and their entries and attribution in `hill.json`. `--out <dir>` on both writes elsewhere. `HILL_OSM` and `HILL_DEM` may stand for `--osm` and `--dem`. The DEM's own keys must name the config's UTM zone (NAD83, NAD83(CSRS) or WGS 84); a DEM in another zone is refused.

The trees are found by `scripts/treetops.py`: the tops of NRCan's HRDEM canopy (1 m surface minus 1 m ground), found in the survey's own cells rather than warped first, 3 m and taller, with a search radius that grows with the tree, flat roofs left out, and overhead wires left out (below); their crowns are a rule of height, not surveyed.

**Wires.** In HRDEM's canopy an overhead wire is a ridge three to five cells wide along a street or lane, and the tops found on it make straight rows of "trees". A top is taken for a wire when, in a ring 2 to 6 m out, the canopy still above 0.4 of its height lies along one axis (the doubled angles of those cells agree, `|mean e^2iθ| ≥ 0.6`), on both sides of it (at least a quarter of them each side), and fills at most 0.4 of the ring; flat roofs are not counted as canopy round it. A crown falls away in every direction, and a wood has canopy all round. Tuned on Hart against LiDARBC's sharper 2024 surface, on the 1 m cells: it takes 330 of 2,841 tops in the test area (about half of those on the wire rows; wires that branch to the houses are missed), 6 of which had a LiDARBC tree top within 1.5 m, so the share of tops on a LiDARBC tree rises from 50.4% to 56.8% and the share of LiDARBC tree tops found falls from 46.3% to 46.1%. On 2 m cells it takes 182 of 2,556, one of them a tree; at Revelstoke (2 m cells) it takes 264 of 242,454 tops in the boundary's box, all on straight street lines in the town. PGMaps (`scripts/ski-hills/build_forest.py` there) imports the same file: its map of a hill with a package draws this package's `trees.bin`, and for any other hill finds its trees with the same rules, so the map and the ride agree about where the trees are.

### A large hill

Hart is small (a 598 × 554 m grid). Revelstoke is large (a 1,432 × 1,218 grid at 4 m, 5.7 × 4.9 km, 1,880 m of relief, 340,148 trees over 7.7 km), and the same code carries both; nothing in it names either.

- **The package.** The terrain's spacing is a config's (`terrain.pixelM`; Revelstoke's 4 m keeps `terrain.bin` to 3.5 MB). Its trees go in steps of `trees.unitM` (0.125 m, for a square to 8,191 m), found in 2 m cells, all kept under a cap of 400,000 that is written into `hill.json`. The land round it reaches 15.4 km at 32 m; where HRDEM has no LiDAR (22% of that square) the ground is MRDEM's and the cover none. The whole package is 6.6 MB.
- **The ground** (`world/ground.ts`): a hill of up to 300,000 heights is one mesh of all of them, as Hart always was; a larger one is drawn in tiles of 64 cells, each stepping 1, 2, 4, 8 or 16 cells as its distance from the rider grows (within 360 m, 800 m, 1.7 km, 3.6 km and beyond), with skirts that hide the step between neighbours, made a few at a time (1.5 ms a frame) and kept for a while once made.
- **The run field** (`world/runField.ts`): a hill that fits one 640 m square has one field of all of it; a larger one a 640 m field round the rider, at the same half metre, the next one built a segment at a time (2 ms a frame) once the rider is 150 m from the centre and swapped in whole, so the grip and the grooves are the same as from a field of the whole hill (tested cell for cell). Physics asking outside it gets a field made there at once.
- **The trees** (`world/forest.ts`): kept in 128 m cells and looked at only within reach, nearest first. Where more than 80,000 could stand in reach at once, those past 500 m are thinned by one even share for the hill (worked out from the densest place), and the kinds of tree are brought up to date one a frame. Clearing the runs and lifts asks only the stretches of line near each tree (`LineReach`), with the same answers as measuring to every line.
- **The 2D map and minimap** shade the ground no finer than the hill's own grid and space the contours to at most 100 over the hill (5 m at Hart, 25 m at Revelstoke). The ride's minimap is drawn whole up to 6 million pixels; past that it is a 1,024 px window round the rider (`minimapWindow.ts`).
- **What is out of sight** is not drawn: the ground of a hill in one mesh, the land round it and the marker poles are cut into cells (`world/cells.ts`), and the far trees into a ring and twelve wedges round the rider, each with its own bounds, so three.js leaves out what the camera cannot see. The picture is the same.
- **Measured on this Mac** (Apple GPU, Chrome, 1400 × 900, the ride's own picture, a scripted rider down Pitch Black, 2,975 m and 1,167 m of drop, about 3½ minutes): frame time median 16.7 ms, 95th percentile 16.7, 99th 16.8, 6 frames of 12,353 over 20 ms (worst 33 ms); a glade (Big Woody) 16.7 / 16.8 with none over 20 ms. The ride is ready 4.8 s after the page asks (Hart 0.9 s). The JS heap after a collection was 83 MB (261 MB with the typed arrays it holds) on the dev build; between collections it reaches 900 MB, mostly the run field windows let go.

What is still not done, for a hill larger than this one or for any hill:

- **The extracts.** The OSM API's map call stops at 50,000 nodes (Revelstoke's box is 25,708); a larger box needs Overpass. A 1 m DEM over a large hill is read whole into memory; Revelstoke's comes from HRDEM at 4 m.
- **The trees past the cap.** A square past 8,191 m, or more than the cap, needs tiles of trees, which the format does not have.
- **The ride's look far off.** Past the run field round the rider (about 300 m ahead) a groomed run is drawn as powder; past 500 m the trees are thinned; the land past 2.6 km is the coarse ground.
- **Lifts.** How each lift runs (seats, people an hour, minutes, station outlines) is not in the package: PGMaps adds it from its own hill file, and this app on its own draws each lift as is usual for its kind. Loading platforms cannot be ridden on.

## Revelstoke data and provenance

The Revelstoke Mountain Resort package in `public/hills/revelstoke/` was built from `scripts/hills/revelstoke.json` the same way:

| Source | What it provides | Licence |
| --- | --- | --- |
| [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | Runs, lifts, glades and parks (ways and multipolygon relations), the hill's boundary (way 475720359), forest, buildings and roads, read as PGMaps' map reads them; names are OpenStreetMap's | ODbL 1.0 |
| [NRCan HRDEM mosaic](https://open.canada.ca/data/en/dataset/0fe65119-e96e-4a57-8bfe-9d9245fba06b) | The hill's ground (1 m DTM averaged to 4 m), the land round it, and the trees (1 m surface minus ground, in 2 m cells). Under the hill it is LiDAR flown for BC's Riverine Floodplain mapping in 2019 (the lower two thirds) and for the Golden project in 2021 (the upper mountain), by HRDEM's project footprints; LiDARBC has only the 2019 floodplain sheet here (082l100), which covers about two thirds of the hill | Open Government Licence – Canada |
| [NRCan MRDEM 30 m](https://open.canada.ca/data/en/dataset/18752265-bda3-498c-a4ba-9dfe68cb98da) | Ground of the land round the hill where HRDEM has no LiDAR (22% of the 15.4 km square) | Open Government Licence – Canada |

Hill summary: 1,248 ha within the boundary, from 474 m to 2,354 m (1,880 m of relief on the grid inside the boundary), 90 run ways (20 easy, 35 intermediate, 27 advanced, 8 expert; 88.3 km, longest 8,141 m), 3 gladed runs and 21 areas (19 glades), 7 lifts (two gondola sections, three chairs, two carpets; 7.5 km). Files: `terrain.bin` 3.5 MB, `trees.bin` 2.0 MB (340,148 trees, all kept), `surroundings.bin` 0.9 MB (480 × 480 at 32 m), `roads.geojson` 199 kB, `runs.geojson` 78 kB, `neighbourhood.json` 36 kB, `areas.geojson` 31 kB, `buildings.geojson` 25 kB, `forest.geojson` 6 kB, `lifts.geojson` 5 kB, `hill.json` 4 kB, `boundary.geojson` 3 kB: 6.6 MB in all.

```bash
uv run scripts/fetch_sources.py revelstoke --dir /path/to/extracts    # the OSM API's map call, and HRDEM's ground at 4 m
npm run data:hill -- revelstoke --osm /path/to/extracts/osm.json --dem /path/to/extracts/dem.tif
uv run scripts/build_surroundings.py revelstoke --osm /path/to/extracts/osm.json
```

## Hart Highlands data and provenance

The committed Hart Highlands package in `public/hills/hart-highlands/` was built from `scripts/hills/hart-highlands.json` by `scripts/build-hill.mjs` from the first two sources below, and `scripts/build_surroundings.py` added the land around it:

| Source | What it provides | Licence |
| --- | --- | --- |
| [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | Ski runs, lifts, hill boundary (`landuse=winter_sports`) and forest polygons | ODbL 1.0 |
| [LiDARBC 2024 1 m DEM](https://www2.gov.bc.ca/gov/content/data/geographic-data-services/lidarbc) | Bare-earth terrain elevations (downsampled to a 2 m grid) | Open Government Licence – British Columbia |
| [NRCan HRDEM mosaic](https://open.canada.ca/data/en/dataset/0fe65119-e96e-4a57-8bfe-9d9245fba06b) | Surrounding ground; trees, from the 1 m surface minus the ground | Open Government Licence – Canada |

Hill summary: 8.3 ha / 20.5 acres, summit 760.6 m, base 711.1 m, 49.6 m vertical drop, 12 runs (6 easy, 5 intermediate, 1 advanced; 2.03 km of piste, longest 304 m), 3 drag lifts (407 m total), plus 116 surrounding OSM building footprints and 28 road segments clipped to the terrain grid. Only one run has a published name in OSM ("Terrain Park"); unnamed runs and lifts are labelled by difficulty/type with an ordinal (e.g. "Easy run 6", "Drag lift 2"). Terrain grid: 300 × 278 cells at 2 m (598 m × 554 m), WGS 84 / UTM zone 10N.

Raw extracts are not committed; the scripts take local paths (_Building a hill package_):

```bash
uv run scripts/fetch_sources.py hart-highlands --dir /path/to/extracts
npm run data:hill -- hart-highlands --osm /path/to/extracts/osm.json --dem /path/to/extracts/dem.tif
uv run scripts/build_surroundings.py hart-highlands --osm /path/to/extracts/osm.json
```

The OpenStreetMap extract is the API's map call for the config's box; the DEM is the four LiDARBC 2024 1 m tiles mosaicked over its `dem.bbox`, in NAD83(CSRS) / UTM zone 10N. Rebuilt this way, every file of the package is the same, byte for byte, as the one committed. The Node script needs the `geotiff` package (already a devDependency); the Python ones say what they need in their headers, for `uv run`.

Attribution for every source is embedded in `hill.json` and rendered in the app's Sources panel.

## Testing

- `npm test` runs the Vitest unit suite: coordinate projection, terrain heightfield sampling/slope, hill package loading, router routing (summit → base descent, base → summit lift, cross-trail traverse), the trees, their species (`hill/forestZones.test.ts`) and what a rider in the air meets of them in either picture (`world/rideGround.test.ts`), the land around the hill, the run field, baked shadows, snow tracks, the rider's joints, the rider's stances on both (`figure/figure.test.ts`: proportions, boots on the gear, nothing under the snow, mirrored turns, no jumps between stances), the handling of board and skis, a ride down every Hart run on both, the large hill (`largeHill.test.ts`: Revelstoke's package, routes from the summit to the base and back up by lift, rides on board and skis down its longest run, a blue, a black and every glade, slowly among the trees; `world/largeHill.test.ts`: run field windows cell for cell against a whole field, ground tiles, the tree line index against measuring to every run), and the ride's things as numbers (`rideParts.test.ts`: scenery bounds and counts, the rider's parts numbered alike in every pose, zero matrices for what is not shown, the spray), the lifts (`world/lifts/`: towers, clearance over the snow, carriers evenly spaced at any time, solids that face out; `liftRide.test.ts`: waiting, riding and getting off).
- `npm run smoke` serves `dist/` on an ephemeral port, opens it in headless Chromium via `playwright-core`, and checks:
  - trail map canvas, hill stats, terrain metadata, run/lift lists and default planned route with elevation profile;
  - feature selection, base → summit lift routing, map point picking, swap/clear/find route, layer toggles (including buildings & roads), the trees on the winter map;
  - Ride School tutorial, progress bar, active prompt and skip; hold-to-wind jump, grab trick scoring, skier acceleration/timer, Wing/Suit/Drink abilities, look back, lie down/stand up, pause panel freezing the timer, HUD toggle, tuner sliders, sound mute, replay start/exit, clip recording start/stop, camera cycle, lift ride start/dismount and return to the map;
  - braking to a stop, switch, skis and the falls setting; then a ride on a phone-sized screen by two-finger touch;
  - launching a ride along the planned route;
  - mobile viewport layout (no horizontal overflow) and mobile ride view;
  - zero console errors, page errors, failed requests or HTTP error responses.
- Screenshots are written to `artifacts/` (`smoke-map.png`, `smoke-map-detail.png`, `smoke-ride-school.png`, `smoke-ride.png`, `smoke-mobile.png`, `smoke-mobile-ride.png`). Both `dist/` and `artifacts/` are git-ignored.
- Chrome is discovered from `CHROME_PATH`, standard install paths, or a Playwright browser cache; set `CHROME_PATH` if needed.
- `?measure` in the address hands the ride to a measuring script as `window.hartRide` (its rider, ground, controls and picture), for frame times on a scripted ride; nothing else reads it.

## Design notes and limits

- The router is a simple time-weighted graph intended for planning; it assumes runs are skiable top → bottom and lifts carry riders base → top. It does not model lift queues, closures or avalanche terrain.
- The 3D ride is an arcade model, not a ski-simulation physics engine: trees slow and push the skier, buildings/lift towers are visual, and skiers stay within the terrain grid. A lift has no queue: the rider takes the next carrier, alone.
- A replay keeps the last five minutes, 24 moments a second, in memory only: closing the ride loses it. Clip recording depends on `HTMLCanvasElement.captureStream`/`MediaRecorder` (WebM, downloaded to the browser's downloads folder) and falls back with a toast where unsupported.
- One hill at a time is loaded by the current app shell; the data loader and runtime model accept any conforming hill package.
- Hills without a `skimap` entry in `hill.json`, Hart among them, show no choice of background.

Known rough edges (17 December 2026):

- Name boards and run signs are not lit at night.
- The skis poke through a gondola cabin for a moment as the rider steps in, and a little through its back on the way up. Cabin windows have no glass.
- Switching the headlamp on for the first time in a ride stops the picture once, for about 0.1 s, while its shaders compile.
- The phone layouts (the touch controls, the replay and photo bars, the lift button) have been checked on a simulated phone, upright and sideways, not on a real one.
- Only the nearest 40 chairs, cabins or bars of each model move and are drawn.

## Licence

Code: MIT (see `LICENSE`). Derived Hart Highlands data retains the source licences listed above (ODbL 1.0 for OpenStreetMap data; OGL-BC for LiDARBC terrain; OGL-Canada for HRDEM).
