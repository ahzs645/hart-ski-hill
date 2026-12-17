/**
 * The rider's headlamp: a beam that lights the snow, the trees and whatever else is lit, with their shadows, and a weak
 * light near the rider for what the snow throws back on them. Snow in the air is not lit by the scene's lights, so it
 * is given the beam as numbers (`LAMP_GLSL`).
 */

import * as THREE from 'three';
import { RIDE_LAMP, type Point3 } from '../rideRenderer';

const STRENGTH = 9;
const HALF = THREE.MathUtils.degToRad(RIDE_LAMP.halfAngleDegrees);

/** `lampAt(world)`: how much of the beam's light falls on a place, 0 to about 1 close by. Needs the `uLamp*` uniforms. */
export const LAMP_GLSL = /* glsl */ `
  uniform vec3 uLampAt, uLampTo;
  uniform float uLampOn;
  float lampAt(vec3 world) {
    if (uLampOn <= 0.0) return 0.0;
    vec3 d = world - uLampAt;
    float far = length(d);
    float cone = smoothstep(${Math.cos(HALF).toFixed(4)}, ${Math.cos(HALF * 0.55).toFixed(4)}, dot(d, uLampTo) / max(far, 0.01));
    return uLampOn * cone * min(1.0, 5.0 / max(far, 1.0)) * smoothstep(${RIDE_LAMP.reachM.toFixed(1)}, ${(RIDE_LAMP.reachM * 0.4).toFixed(1)}, far);
  }`;

export class Headlamp {
  readonly group = new THREE.Group();
  readonly uniforms = {
    uLampAt: { value: new THREE.Vector3() },
    uLampTo: { value: new THREE.Vector3(0, 0, 1) },
    uLampOn: { value: 0 },
  };
  private readonly beam: THREE.SpotLight;
  private readonly near: THREE.PointLight;

  constructor(shadowMapSize: number) {
    const colour = new THREE.Color().setRGB(...RIDE_LAMP.colour);
    // Light falling off slower than it does: the eye opens for the far end of a beam, a picture cannot.
    this.beam = new THREE.SpotLight(colour, STRENGTH, RIDE_LAMP.reachM, HALF, 0.8, 0.6);
    this.beam.castShadow = true;
    this.beam.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    // The lamp is on the rider's own head: nothing nearer than this shades the beam.
    this.beam.shadow.camera.near = 1.2;
    this.beam.shadow.bias = -0.002;
    this.beam.shadow.normalBias = 0.05;
    this.near = new THREE.PointLight(colour, 0.55, 6, 1.6);
    this.group.add(this.beam, this.beam.target, this.near);
    this.group.visible = false;
    this.group.name = 'headlamp';
  }

  /** Whether the lamp is lit now; the scene's shaders are made again the first time it is. */
  set(lamp: { at: Point3; toward: Point3 } | undefined): void {
    this.group.visible = lamp !== undefined;
    this.uniforms.uLampOn.value = lamp ? 1 : 0;
    if (!lamp) return;
    const { at, toward } = lamp;
    const from = this.uniforms.uLampAt.value.set(at.x, at.y, at.z);
    const to = this.uniforms.uLampTo.value.set(toward.x, toward.y, toward.z);
    this.beam.position.copy(from);
    this.beam.target.position.copy(from).addScaledVector(to, 10);
    this.near.position.copy(from).addScaledVector(to, 1.6);
    this.near.position.y -= 0.9;
  }

  dispose(): void {
    this.beam.dispose();
    this.near.dispose();
  }
}
