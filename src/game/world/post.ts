/**
 * Turns the rendered scene into the final picture: haze by distance, contact
 * shading, sun rays, glow, tone curve and a light grade. Everything reads one
 * scene render and its depth, so the scene itself is drawn only once.
 */

import * as THREE from 'three';
import { Atmosphere } from './atmosphere';

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DEPTH = /* glsl */ `
  uniform sampler2D tDepth;
  uniform mat4 uInvProjection;
  vec3 viewAt(vec2 uv) {
    vec4 p = uInvProjection * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).r * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }`;

const GLOW_LEVELS = 5;

function pass(uniforms: Record<string, THREE.IUniform>, fragmentShader: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false });
}

export interface PostQuality {
  contactShading: boolean;
  samples: number;
}

export class PostPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly quad: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.Camera();
  private readonly scene: THREE.WebGLRenderTarget;
  private readonly shade: THREE.WebGLRenderTarget;
  private readonly shadeBlur: THREE.WebGLRenderTarget;
  private readonly rays: THREE.WebGLRenderTarget;
  private readonly raysBlur: THREE.WebGLRenderTarget;
  private readonly glow: THREE.WebGLRenderTarget[] = [];
  private readonly invProjection = new THREE.Matrix4();
  private readonly sunView = new THREE.Vector3();
  private readonly sunScreen = new THREE.Vector3();
  private readonly shadeMaterial: THREE.ShaderMaterial;
  private readonly shadeBlurMaterial: THREE.ShaderMaterial;
  private readonly raysMaterial: THREE.ShaderMaterial;
  private readonly raysBlurMaterial: THREE.ShaderMaterial;
  private readonly downMaterial: THREE.ShaderMaterial;
  private readonly upMaterial: THREE.ShaderMaterial;
  private readonly finalMaterial: THREE.ShaderMaterial;
  contactShading: boolean;
  reduceEffects = false;
  private readonly atmosphere: Atmosphere;

  constructor(renderer: THREE.WebGLRenderer, quality: PostQuality, atmosphere = new Atmosphere()) {
    this.renderer = renderer;
    this.atmosphere = atmosphere;
    this.contactShading = quality.contactShading;
    const half = { type: THREE.HalfFloatType, depthBuffer: false };
    this.scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: quality.samples });
    this.scene.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.shade = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.shadeBlur = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.rays = new THREE.WebGLRenderTarget(1, 1, half);
    this.raysBlur = new THREE.WebGLRenderTarget(1, 1, half);
    for (let i = 0; i < GLOW_LEVELS; i++) this.glow.push(new THREE.WebGLRenderTarget(1, 1, half));

    const depth = { tDepth: { value: this.scene.depthTexture }, uInvProjection: { value: this.invProjection } };
    this.shadeMaterial = pass(
      { ...depth, uPixel: { value: new THREE.Vector2() }, uScale: { value: 1 } },
      /* glsl */ `
      varying vec2 vUv;
      uniform vec2 uPixel;
      uniform float uScale;
      ${DEPTH}
      void main() {
        vec3 p = viewAt(vUv);
        float far = -p.z;
        if (far > 90.0) { gl_FragColor = vec4(1.0); return; }
        vec3 dx1 = viewAt(vUv + vec2(uPixel.x, 0.0)) - p, dx0 = p - viewAt(vUv - vec2(uPixel.x, 0.0));
        vec3 dy1 = viewAt(vUv + vec2(0.0, uPixel.y)) - p, dy0 = p - viewAt(vUv - vec2(0.0, uPixel.y));
        vec3 n = normalize(cross(abs(dx1.z) < abs(dx0.z) ? dx1 : dx0, abs(dy1.z) < abs(dy0.z) ? dy1 : dy0));
        float radius = clamp(far * 0.06, 0.35, 2.4);
        float reach = min(radius * uScale / far, 0.12);
        float spin = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2832;
        float sum = 0.0;
        for (int i = 0; i < 11; i++) {
          float t = (float(i) + 0.5) / 11.0;
          float a = spin + float(i) * 2.39996;
          vec2 uv = vUv + vec2(cos(a), sin(a) * uPixel.y / uPixel.x) * reach * sqrt(t);
          vec3 d = viewAt(uv) - p;
          float len = length(d);
          sum += max(0.0, dot(d, n) / (len + 1e-4) - 0.12) * smoothstep(radius * 1.6, radius * 0.4, len);
        }
        gl_FragColor = vec4(vec3(mix(1.0 - clamp(sum / 11.0 * 2.1, 0.0, 0.8), 1.0, smoothstep(50.0, 90.0, far))), 1.0);
      }`,
    );
    this.shadeBlurMaterial = pass(
      { ...depth, tShade: { value: this.shade.texture }, uPixel: { value: new THREE.Vector2() } },
      /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D tShade;
      uniform vec2 uPixel;
      ${DEPTH}
      void main() {
        float z = viewAt(vUv).z, sum = 0.0, total = 0.0;
        for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
          vec2 uv = vUv + vec2(x, y) * uPixel;
          float w = exp(-abs(viewAt(uv).z - z) * 8.0 / max(1.0, -z * 0.2));
          sum += texture2D(tShade, uv).r * w;
          total += w;
        }
        gl_FragColor = vec4(vec3(sum / total), 1.0);
      }`,
    );
    this.raysMaterial = pass(
      { tScene: { value: this.scene.texture }, tDepth: depth.tDepth, uSun: { value: new THREE.Vector2() }, uAspect: { value: 1 } },
      /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D tScene, tDepth;
      uniform vec2 uSun;
      uniform float uAspect;
      void main() {
        float sky = step(0.99999, texture2D(tDepth, vUv).r);
        float d = length((vUv - uSun) * vec2(uAspect, 1.0));
        gl_FragColor = vec4(min(texture2D(tScene, vUv).rgb, vec3(4.0)) * sky * smoothstep(0.75, 0.0, d), 1.0);
      }`,
    );
    this.raysBlurMaterial = pass(
      { tRays: { value: null }, uSun: this.raysMaterial.uniforms.uSun, uReach: { value: 1 } },
      /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D tRays;
      uniform vec2 uSun;
      uniform float uReach;
      void main() {
        vec2 step_ = (uSun - vUv) * uReach / 12.0;
        vec3 sum = vec3(0.0);
        float w = 1.0, total = 0.0;
        for (int i = 0; i < 12; i++) {
          sum += texture2D(tRays, vUv + step_ * float(i)).rgb * w;
          total += w;
          w *= 0.94;
        }
        gl_FragColor = vec4(sum / total, 1.0);
      }`,
    );
    const blur = { tFrom: { value: null }, uPixel: { value: new THREE.Vector2() } };
    this.downMaterial = pass(
      { ...blur, uFirst: { value: 0 } },
      /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D tFrom;
      uniform vec2 uPixel;
      uniform float uFirst;
      vec3 take(vec2 o) {
        vec3 c = min(texture2D(tFrom, vUv + o * uPixel).rgb, vec3(12.0));
        float l = max(c.r, max(c.g, c.b));
        return uFirst > 0.5 ? c * smoothstep(1.1, 2.6, l) : c;
      }
      void main() {
        gl_FragColor = vec4(take(vec2(0.0)) * 0.5 + (take(vec2(-1, -1)) + take(vec2(1, -1)) + take(vec2(-1, 1)) + take(vec2(1, 1))) * 0.125, 1.0);
      }`,
    );
    this.upMaterial = pass(
      { tFrom: { value: null }, uPixel: { value: new THREE.Vector2() } },
      /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D tFrom;
      uniform vec2 uPixel;
      vec3 take(vec2 o) { return texture2D(tFrom, vUv + o * uPixel).rgb; }
      void main() {
        vec3 c = take(vec2(0, 2)) + take(vec2(0, -2)) + take(vec2(2, 0)) + take(vec2(-2, 0));
        c += 2.0 * (take(vec2(1, 1)) + take(vec2(1, -1)) + take(vec2(-1, 1)) + take(vec2(-1, -1)));
        gl_FragColor = vec4(c / 12.0, 1.0);
      }`,
    );
    this.upMaterial.blending = THREE.AdditiveBlending;
    this.upMaterial.transparent = true;
    this.finalMaterial = pass(
      {
        ...depth,
        tScene: { value: this.scene.texture },
        tShade: { value: this.shadeBlur.texture },
        tRays: { value: this.raysBlur.texture },
        tGlow: { value: this.glow[0].texture },
        uShade: { value: 1 },
        uRays: { value: 0 },
        uGlow: { value: 0.09 },
        uSunView: { value: this.sunView },
        uUpView: { value: new THREE.Vector3() },
        uHaze: { value: atmosphere.haze },
        uHorizon: { value: atmosphere.horizon },
        uHazeM: atmosphere.uniforms.uHazeM,
      },
      /* glsl */ `
      varying vec2 vUv;
      uniform sampler2D tScene, tShade, tRays, tGlow;
      uniform float uShade, uRays, uGlow, uHazeM;
      uniform vec3 uSunView, uUpView, uHaze, uHorizon;
      ${DEPTH}
      void main() {
        vec3 c = texture2D(tScene, vUv).rgb;
        vec3 p = viewAt(vUv);
        float far = length(p);
        float solid = 1.0 - step(0.99999, texture2D(tDepth, vUv).r);
        // Shade takes blue skylight with it last, so corners go cool rather than black.
        float ao = mix(1.0, texture2D(tShade, vUv).r, uShade);
        c *= mix(vec3(1.0), pow(vec3(ao), vec3(1.15, 1.05, 0.85)), solid);
        // Haze takes the colour of the horizon behind it.
        vec3 dir = p / far;
        vec3 flatDir = normalize(dir - uUpView * dot(dir, uUpView));
        vec3 flatSun = normalize(uSunView - uUpView * dot(uSunView, uUpView));
        float side = 0.5 + 0.5 * dot(flatDir, flatSun);
        vec3 haze = mix(uHaze, uHorizon, side * side);
        float amount = 1.0 - exp(-pow(far / uHazeM, 1.25));
        c = mix(c, haze, amount * solid * 0.96);
        // The rays are lit air, so what stands close has little of them in front of it: the rider keeps their colours.
        float air = mix(1.0, 0.1 + 0.9 * (1.0 - exp(-far / 90.0)), solid);
        c += texture2D(tRays, vUv).rgb * vec3(1.0, 0.78, 0.56) * uRays * air;
        c += texture2D(tGlow, vUv).rgb * uGlow;
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        vec3 g = gl_FragColor.rgb;
        float l = dot(g, vec3(0.2126, 0.7152, 0.0722));
        g = mix(vec3(l), g, 1.06);
        g += mix(vec3(-0.012, -0.004, 0.03), vec3(0.022, 0.006, -0.02), smoothstep(0.15, 0.85, l));
        g = mix(g, g * g * (3.0 - 2.0 * g), 0.22);
        vec2 v = vUv - 0.5;
        g *= 1.0 - dot(v, v) * 0.34;
        g += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
        gl_FragColor = vec4(g, 1.0);
      }`,
    );
    this.finalMaterial.toneMapped = true;

    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(triangle, this.finalMaterial);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  setSize(w: number, h: number): void {
    const at = (d: number): [number, number] => [Math.max(1, Math.ceil(w / d)), Math.max(1, Math.ceil(h / d))];
    this.scene.setSize(w, h);
    this.shade.setSize(...at(2));
    this.shadeBlur.setSize(...at(2));
    this.rays.setSize(...at(4));
    this.raysBlur.setSize(...at(4));
    this.glow.forEach((target, i) => target.setSize(...at(2 ** (i + 1))));
    for (const m of [this.shadeMaterial, this.shadeBlurMaterial]) m.uniforms.uPixel.value.set(1 / this.shade.width, 1 / this.shade.height);
    this.raysMaterial.uniforms.uAspect.value = w / h;
  }

  private draw(material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    const { renderer } = this;
    renderer.setRenderTarget(this.scene);
    renderer.render(scene, camera);
    const autoClear = renderer.autoClear;
    const autoShadow = renderer.shadowMap.autoUpdate;
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    this.invProjection.copy(camera.projectionMatrixInverse);

    if (this.contactShading) {
      this.shadeMaterial.uniforms.uScale.value = camera.projectionMatrix.elements[0] * 0.5;
      this.draw(this.shadeMaterial, this.shade);
      this.draw(this.shadeBlurMaterial, this.shadeBlur);
    }

    const sunDir = this.atmosphere.sunDir;
    this.sunView.copy(sunDir).transformDirection(camera.matrixWorldInverse);
    this.finalMaterial.uniforms.uUpView.value.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
    this.sunScreen.copy(camera.position).addScaledVector(sunDir, 1000).project(camera);
    // No rays from a sun behind cloud or under the horizon.
    const ahead = this.reduceEffects ? 0 : THREE.MathUtils.smoothstep(-this.sunView.z, 0.35, 0.8) * this.atmosphere.uniforms.uSunShow.value;
    if (ahead > 0) {
      this.raysMaterial.uniforms.uSun.value.set(this.sunScreen.x * 0.5 + 0.5, this.sunScreen.y * 0.5 + 0.5);
      this.draw(this.raysMaterial, this.rays);
      const blur = this.raysBlurMaterial.uniforms;
      for (const [from, to, reach] of [
        [this.rays, this.raysBlur, 0.9],
        [this.raysBlur, this.rays, 0.3],
        [this.rays, this.raysBlur, 0.08],
      ] as const) {
        blur.tRays.value = from.texture;
        blur.uReach.value = reach;
        this.draw(this.raysBlurMaterial, to);
      }
    }

    if (!this.reduceEffects) this.drawGlow();
    this.finalMaterial.uniforms.uGlow.value = this.reduceEffects ? 0 : 0.09;
    this.finalMaterial.uniforms.uShade.value = this.contactShading ? 1 : 0;
    this.finalMaterial.uniforms.uRays.value = ahead * 0.34;
    this.draw(this.finalMaterial, null);
    renderer.autoClear = autoClear;
    renderer.shadowMap.autoUpdate = autoShadow;
  }

  private drawGlow(): void {
    const down = this.downMaterial.uniforms;
    let from = this.scene;
    this.glow.forEach((target, i) => {
      down.tFrom.value = from.texture;
      down.uPixel.value.set(1 / from.width, 1 / from.height);
      down.uFirst.value = i === 0 ? 1 : 0;
      this.draw(this.downMaterial, target);
      from = target;
    });
    const up = this.upMaterial.uniforms;
    for (let i = GLOW_LEVELS - 1; i > 0; i--) {
      up.tFrom.value = this.glow[i].texture;
      up.uPixel.value.set(0.5 / this.glow[i].width, 0.5 / this.glow[i].height);
      this.draw(this.upMaterial, this.glow[i - 1]);
    }
  }

  dispose(): void {
    for (const t of [this.scene, this.shade, this.shadeBlur, this.rays, this.raysBlur, ...this.glow]) t.dispose();
    for (const m of [
      this.shadeMaterial, this.shadeBlurMaterial, this.raysMaterial, this.raysBlurMaterial,
      this.downMaterial, this.upMaterial, this.finalMaterial,
    ]) m.dispose();
    this.quad.geometry.dispose();
  }
}
