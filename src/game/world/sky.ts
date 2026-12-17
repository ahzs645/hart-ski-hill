/** Sky dome: gradient, sun disc and glow, and thin streaks of high cloud. */

import * as THREE from 'three';
import { Atmosphere } from './atmosphere';

/** The dome, drawn from `atmosphere`'s sun and colours (the ride's own when none is given). */
export function createSky(radius: number, atmosphere = new Atmosphere()): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSun: { value: atmosphere.sunDir },
      uZenith: { value: atmosphere.zenith },
      uMid: { value: atmosphere.mid },
      uHorizon: { value: atmosphere.horizon },
      uHaze: { value: atmosphere.haze },
      uSunShow: atmosphere.uniforms.uSunShow,
      uCloud: atmosphere.uniforms.uCloud,
      uDay: atmosphere.uniforms.uDay,
      uMoonShow: atmosphere.uniforms.uMoonShow,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun, uZenith, uMid, uHorizon, uHaze;
      uniform float uSunShow, uCloud, uDay, uMoonShow;
      varying vec3 vDir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        vec3 d = normalize(vDir);
        float up = max(d.y, 0.0);
        float sun = max(dot(d, uSun), 0.0);
        // The warm band hugs the horizon, and reaches higher on the sun's side.
        float side = 0.5 + 0.5 * dot(normalize(d.xz + 1e-5), normalize(uSun.xz));
        vec3 low = mix(uHaze, uHorizon, side * side);
        vec3 c = mix(low, uMid, smoothstep(0.0, mix(0.16, 0.34, side), up));
        c = mix(c, uZenith, smoothstep(0.18, 0.72, up));
        // High cloud, stretched along the wind.
        vec2 p = d.xz / (d.y + 0.12);
        float streak = noise(p * vec2(1.1, 5.0)) * 0.6 + noise(p * vec2(2.7, 13.0) + 4.0) * 0.4;
        float cloud = smoothstep(0.6, 0.85, streak) * smoothstep(0.03, 0.14, up) * (1.0 - smoothstep(0.45, 0.8, up));
        // Under full cloud the streaks are lost in it; at night they are not lit.
        c = mix(c, mix(vec3(0.95, 0.72, 0.74), vec3(1.25, 0.95, 0.72), side * side) * uDay, cloud * 0.4 * (1.0 - uCloud) * uDay);
        c += vec3(1.0, 0.62, 0.34) * (pow(sun, 10.0) * 0.28 + pow(sun, 70.0) * 0.55) * uSunShow;
        c += vec3(1.0, 0.86, 0.62) * (pow(sun, 900.0) * 3.0 + smoothstep(0.99965, 0.9999, sun) * 14.0) * uSunShow;
        // By night uSun is the moon's place: a pale disc and a faint glow round it.
        c += vec3(0.7, 0.78, 1.0) * (pow(sun, 40.0) * 0.08 + pow(sun, 400.0) * 0.3 + smoothstep(0.99985, 0.99995, sun) * 2.2) * uMoonShow;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), material);
  dome.name = 'sky';
  dome.frustumCulled = false;
  dome.renderOrder = -1;
  return dome;
}
