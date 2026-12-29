/**
 * Snow: grooves along the groomed runs, wind-worked powder beside them, the marks
 * riders leave, and long baked shadows past the reach of the real-time ones.
 * All of it is slope added to the surface normal, so the low sun does the drawing.
 */

import * as THREE from 'three';
import { SHADOW_FADE, SUN_DIR } from './light';
import { POOL_GLSL, type NightLights } from './nightLights';

/** Wider than real corduroy (about 3 cm), so it still reads from a chase camera. */
const GROOVE_PITCH_M = 0.14;
/** One pass of a groomer's tiller. */
const TILLER_M = 5;

export interface SnowTextures {
  /** See `RunField`: the last two channels are the direction across, as long as 1 + firmness. */
  field: THREE.Texture;
  /** Metres covered by the field, from `fieldOrigin`. */
  fieldSize: THREE.Vector2;
  /** Local metres of the field's first cell: (0, 0) for a field of the whole hill. */
  fieldOrigin?: THREE.Vector2;
  /** Ground paint (roads, forest floor) in rgb and baked sun in alpha, over a square. */
  paint: THREE.Texture;
  paintOrigin: THREE.Vector2;
  paintSpan: number;
  tracks: THREE.Texture;
  tracksCentre: THREE.Vector2;
  tracksSpan: number;
  /** Towards the sun, for the glints; the ride's own when absent. */
  sunDir?: THREE.Vector3;
  /** The hill's lamps by night, whose light lies on the snow. */
  pools?: NightLights['uniforms'];
}

export function createSnowMaterial(t: SnowTextures): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uField: { value: t.field },
      uFieldSize: { value: t.fieldSize },
      uFieldOrigin: { value: t.fieldOrigin ?? new THREE.Vector2() },
      uPaint: { value: t.paint },
      uPaintOrigin: { value: t.paintOrigin },
      uPaintSpan: { value: t.paintSpan },
      uTracks: { value: t.tracks },
      uTracksCentre: { value: t.tracksCentre },
      uTracksSpan: { value: t.tracksSpan },
      uSunDir: { value: t.sunDir ?? SUN_DIR },
      ...t.pools,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnowPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSnowPos = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vSnowPos;
        uniform sampler2D uField, uPaint, uTracks;
        uniform vec2 uFieldSize, uFieldOrigin, uPaintOrigin, uTracksCentre;
        uniform float uPaintSpan, uTracksSpan;
        uniform vec3 uSunDir;
        ${t.pools ? POOL_GLSL.uniforms : ''}
        float snGroomed, snTrack, snSun, snFirm;
        float snHash(vec2 p) {
          vec3 q = fract(vec3(p.xyx) * 0.1031);
          q += dot(q, q.yzx + 33.33);
          return fract((q.x + q.y) * q.z);
        }
        // Value noise with its slope: x is the value, yz the gradient.
        vec3 snNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
          float a = snHash(i), b = snHash(i + vec2(1, 0)), c = snHash(i + vec2(0, 1)), d = snHash(i + vec2(1, 1));
          float k = a - b - c + d;
          return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2(b - a, c - a) + k * u.yx));
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        vec2 snUv = (vSnowPos.xz - uFieldOrigin) / uFieldSize;
        vec4 snField = texture2D(uField, snUv);
        float snIn = step(0.0, min(min(snUv.x, snUv.y), min(1.0 - snUv.x, 1.0 - snUv.y)));
        snGroomed = snField.g * snIn;
        float snLong = length(snField.ba);
        snFirm = clamp(snLong - 1.0, 0.0, 1.0) * snGroomed;
        snField.ba /= max(snLong, 0.001);
        // Firm snow is scraped: a little blue and grey.
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.86, 0.91, 0.98), snFirm);
        vec2 snPaintUv = (vSnowPos.xz - uPaintOrigin) / uPaintSpan;
        vec2 snEdge = min(snPaintUv, 1.0 - snPaintUv);
        float snPainted = smoothstep(0.0, 0.04, min(snEdge.x, snEdge.y));
        vec4 snPaint = texture2D(uPaint, snPaintUv);
        diffuseColor.rgb *= mix(vec3(1.0), snPaint.rgb, snPainted * (1.0 - snGroomed));
        snSun = mix(1.0, snPaint.a, snPainted);
        snTrack = 0.0;`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.42, snFirm * snFirm);')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          float dist = length(vViewPosition);
          vec2 slope = vec2(0.0);
          // Grooves. They fade out before they are finer than a pixel.
          vec3 wander = snNoise(vSnowPos.xz * 0.35);
          float lateral = snField.r + (wander.x - 0.5) * 0.1;
          float wide = fwidth(snField.r);
          float crisp = 1.0 - smoothstep(0.28, 0.6, wide / ${GROOVE_PITCH_M.toFixed(3)});
          float worn = smoothstep(0.35, 0.8, snNoise(vSnowPos.xz * vec2(0.11, 0.09) + 7.0).x);
          slope += snField.ba * sin(lateral * ${((2 * Math.PI) / GROOVE_PITCH_M).toFixed(4)}) * snGroomed * crisp * mix(0.1, 0.045, worn);
          // The seam between two passes, and the berm at the run's edge.
          float pass = abs(fract(snField.r / ${TILLER_M.toFixed(1)}) - 0.5) * ${TILLER_M.toFixed(1)};
          slope += snField.ba * (1.0 - smoothstep(0.0, 0.16 + wide, pass)) * 0.09 * snGroomed * step(wide, 0.5);
          // Powder: drifts, lumps, and a fine grain close up.
          float powder = 1.0 - snGroomed;
          slope += snNoise(vSnowPos.xz * 0.16).yz * mix(0.03, 0.1, powder);
          slope += snNoise(vSnowPos.xz * 0.8 + 3.0).yz * mix(0.012, 0.075, powder) * (1.0 - smoothstep(40.0, 160.0, dist));
          slope += snNoise(vSnowPos.xz * 6.0).yz * mix(0.03, 0.06, powder) * (1.0 - smoothstep(6.0, 24.0, dist));
          // Tracks.
          vec2 off = abs(vSnowPos.xz - uTracksCentre);
          float near = 1.0 - smoothstep(uTracksSpan * 0.36, uTracksSpan * 0.46, max(off.x, off.y));
          if (near > 0.0) {
            vec2 tuv = vSnowPos.xz / uTracksSpan;
            float e = 1.0 / float(textureSize(uTracks, 0).x);
            float here = texture2D(uTracks, tuv).r - ${(128 / 255).toFixed(5)};
            vec2 grad = vec2(
              texture2D(uTracks, tuv + vec2(e, 0.0)).r - texture2D(uTracks, tuv - vec2(e, 0.0)).r,
              texture2D(uTracks, tuv + vec2(0.0, e)).r - texture2D(uTracks, tuv - vec2(0.0, e)).r);
            slope = mix(slope, slope * 0.25, clamp(-here * 6.0, 0.0, 1.0) * near);
            slope += grad * 1.7 * near;
            snTrack = clamp(-here * 3.0, 0.0, 1.0) * near;
          }
          vec3 world = inverseTransformDirection(normal, viewMatrix);
          world = normalize(world - vec3(slope.x, 0.0, slope.y));
          normal = normalize((viewMatrix * vec4(world, 0.0)).xyz);
        }`,
      )
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        {
          float dist = length(vViewPosition);
          // Past the shadow map, the baked shadows take over.
          reflectedLight.directDiffuse *= mix(1.0, snSun, smoothstep(${SHADOW_FADE.from.toFixed(1)}, ${SHADOW_FADE.to.toFixed(1)}, dist));
          reflectedLight.indirectDiffuse *= 1.0 - 0.28 * snTrack;
          // Light scattered inside the snow keeps slopes just past the terminator from going flat grey.
          reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.05, 0.03, 0.02) * snSun;
          ${t.pools ? POOL_GLSL.add : ''}
          // Glints: single crystals that happen to face the sun and the eye.
          if (dist < 22.0) {
            vec3 world = inverseTransformDirection(normal, viewMatrix);
            vec3 eye = normalize(cameraPosition - vSnowPos);
            vec2 cell = floor(vSnowPos.xz * 46.0);
            float dot_ = smoothstep(0.5, 0.15, length(fract(vSnowPos.xz * 46.0) - 0.5));
            float pick = snHash(cell);
            vec3 facet = normalize(world + (vec3(pick, snHash(cell + 17.0), snHash(cell + 41.0)) - 0.5) * 1.3);
            float glint = pow(max(dot(facet, normalize(eye + uSunDir)), 0.0), 260.0);
            float lit = dot_ * smoothstep(0.25, 0.7, reflectedLight.directDiffuse.r);
            reflectedLight.directSpecular += vec3(1.0, 0.86, 0.7) * glint * lit * 3.0 * (1.0 - smoothstep(8.0, 22.0, dist));
          }
        }`,
      );
  };
  return material;
}
