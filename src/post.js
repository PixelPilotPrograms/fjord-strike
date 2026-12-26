import * as THREE from 'three';
import { NOISE_GLSL } from './shaderChunks.js';

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BRIGHT_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tScene;
uniform float uThreshold;
uniform float uKnee;

void main() {
  vec3 c = texture2D(tScene, vUv).rgb;
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 0.0001);
  float contrib = max(soft, br - uThreshold) / max(br, 0.0001);
  gl_FragColor = vec4(c * contrib, 1.0);
}
`;

const BLUR_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tInput;
uniform vec2 uTexel;
uniform vec2 uDirection;
uniform float uRadius;

void main() {
  vec2 stepUV = uDirection * uTexel * uRadius;
  vec3 sum = texture2D(tInput, vUv).rgb * 0.2270270270;
  sum += (texture2D(tInput, vUv + stepUV * 1.0).rgb + texture2D(tInput, vUv - stepUV * 1.0).rgb) * 0.1945945946;
  sum += (texture2D(tInput, vUv + stepUV * 2.0).rgb + texture2D(tInput, vUv - stepUV * 2.0).rgb) * 0.1216216216;
  sum += (texture2D(tInput, vUv + stepUV * 3.0).rgb + texture2D(tInput, vUv - stepUV * 3.0).rgb) * 0.0540540541;
  sum += (texture2D(tInput, vUv + stepUV * 4.0).rgb + texture2D(tInput, vUv - stepUV * 4.0).rgb) * 0.0162162162;
  gl_FragColor = vec4(sum, 1.0);
}
`;

const FINAL_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;

uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform sampler2D tBloomA;
uniform sampler2D tBloomD;

uniform float uLevel;
uniform float uTime;
uniform float uExposure;
uniform float uAspect;
uniform float uTanHalfFov;
uniform float uNear;
uniform float uFar;
uniform float uMotionAmount;
uniform float uFrame;

uniform vec3 uSunDir;
uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;

${NOISE_GLSL}

float linearDepth(float d) {
  float z = d * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}

vec3 hazeColor(vec3 dir) {
  vec2 dxz = normalize(dir.xz + vec2(1e-5));
  vec2 sxz = normalize(uSunDir.xz + vec2(1e-5));
  float az = 0.5 + 0.5 * dot(dxz, sxz);
  vec3 cool = vec3(0.25, 0.35, 0.51);
  vec3 warm = vec3(0.86, 0.42, 0.22);
  float mu = max(dot(dir, uSunDir), 0.0);
  vec3 c = mix(cool, warm, 0.22 + 0.52 * az);
  c += vec3(0.55, 0.22, 0.08) * pow(mu, 5.0) * 0.35;
  return c;
}

vec3 aces(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 linearToSRGB(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 ray = normalize(
    uCamForward +
    uCamRight * (ndc.x * uAspect * uTanHalfFov) +
    uCamUp * (ndc.y * uTanHalfFov)
  );

  float rawDepth = texture2D(tDepth, vUv).x;
  float dist = linearDepth(rawDepth);
  bool isSky = rawDepth > 0.99995;

  // LEVEL 9: subtle lens fringe, corners only.
  float corner = smoothstep(0.30, 0.78, length((vUv - 0.5) * vec2(1.12, 1.0)));
  vec2 fringe = (vUv - 0.5) * 0.0050 * corner;
  vec3 col;
  if (uLevel >= 8.5) {
    col.r = texture2D(tScene, vUv + fringe).r;
    col.g = texture2D(tScene, vUv).g;
    col.b = texture2D(tScene, vUv - fringe).b;
  } else {
    col = texture2D(tScene, vUv).rgb;
  }

  // LEVEL 8: depth-aware motion blur, one frame long at most, jet kept sharp.
  if (uLevel >= 7.5 && uMotionAmount > 0.01) {
    float depthMask = smoothstep(25.0, 150.0, dist);
    float blurPx = 0.027 * uMotionAmount * depthMask;
    if (blurPx > 0.0008) {
      vec2 radial = vUv - 0.5;
      vec3 acc = vec3(0.0);
      float wsum = 0.0;
      for (int i = 0; i < 10; i++) {
        float f = float(i) / 9.0 - 0.5;
        float w = 1.0 - abs(f) * 1.35;
        vec2 suv = vUv + radial * blurPx * f * 2.0;
        acc += texture2D(tScene, suv).rgb * w;
        wsum += w;
      }
      col = acc / wsum;
    }
  }

  // LEVEL 4: atmospheric haze between the camera and every solid pixel.
  if (uLevel >= 3.5 && !isSky) {
    float haze = 1.0 - exp(-max(dist, 0.0) * 0.00021);
    haze = clamp(haze, 0.0, 0.86);
    col = mix(col, hazeColor(ray), haze);
  }

  // LEVEL 9: dual-radius HDR bloom.
  if (uLevel >= 8.5) {
    vec3 smallGlow = texture2D(tBloomA, vUv).rgb;
    vec3 wideGlow = texture2D(tBloomD, vUv).rgb;
    col += smallGlow * 0.40 + wideGlow * 0.52;
  }

  // LEVEL 3+: one exposure number and an ACES curve. Lower levels stay raw.
  if (uLevel >= 2.5) {
    col *= uExposure;
    col = aces(col);
  } else {
    col = clamp(col, 0.0, 1.0);
  }

  // LEVEL 9: teal shadows, amber highlights, soft contrast, protected whites.
  if (uLevel >= 8.5) {
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    vec3 shadowTint = vec3(0.88, 1.02, 1.07);
    vec3 highTint = vec3(1.055, 1.0, 0.905);
    vec3 graded = col * mix(shadowTint, highTint, smoothstep(0.10, 0.74, lum));
    graded = mix(vec3(lum), graded, 0.96);
    graded = (graded - 0.5) * 1.085 + 0.5;
    float whiteKeep = smoothstep(0.72, 0.98, lum);
    col = clamp(mix(graded, col, whiteKeep * 0.60), 0.0, 1.0);

    vec2 q = vUv - 0.5;
    float vig = 1.0 - 0.24 * smoothstep(0.30, 0.94, length(q * vec2(1.06, 1.0)) * 1.28);
    col *= vig;
  }

  vec3 srgb = linearToSRGB(col);

  // LEVEL 9: very fine grain, different every frame.
  if (uLevel >= 8.5) {
    float grain = hash12(vUv * vec2(1723.0, 977.0) + uFrame * 41.73) - 0.5;
    float luma = dot(srgb, vec3(0.299, 0.587, 0.114));
    srgb += grain * 0.024 * (0.45 + 0.55 * (1.0 - luma));
  }

  // Coffee-grade dithering against banding on every level.
  srgb += (hash12(vUv * vec2(1379.0, 829.0) + uFrame * 11.3) - 0.5) / 255.0;

  gl_FragColor = vec4(clamp(srgb, 0.0, 1.0), 1.0);
}
`;

export class PostPipeline {
  constructor(renderer) {
    this.renderer = renderer;
    this.width = 1;
    this.height = 1;
    this.pixelRatio = 1;
    this.renderW = 1;
    this.renderH = 1;
    this.frame = 0;

    this.targets = {};
    this.quadScene = new THREE.Scene();
    this.quadCamera = new THREE.Camera();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    this._v = {
      forward: new THREE.Vector3(),
      right: new THREE.Vector3(),
      up: new THREE.Vector3(),
    };

    this.brightMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT,
      fragmentShader: BRIGHT_FRAG,
      uniforms: {
        tScene: { value: null },
        uThreshold: { value: 1.25 },
        uKnee: { value: 0.35 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT,
      fragmentShader: BLUR_FRAG,
      uniforms: {
        tInput: { value: null },
        uTexel: { value: new THREE.Vector2() },
        uDirection: { value: new THREE.Vector2(1, 0) },
        uRadius: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.finalMat = new THREE.ShaderMaterial({
      vertexShader: FS_VERT,
      fragmentShader: FINAL_FRAG,
      uniforms: {
        tScene: { value: null },
        tDepth: { value: null },
        tBloomA: { value: null },
        tBloomD: { value: null },
        uLevel: { value: 9 },
        uTime: { value: 0 },
        uExposure: { value: 1.0 },
        uAspect: { value: 16 / 9 },
        uTanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(28)) },
        uNear: { value: 0.5 },
        uFar: { value: 14000 },
        uMotionAmount: { value: 0 },
        uFrame: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.3, 0.3, -0.906).normalize() },
        uCamPos: { value: new THREE.Vector3() },
        uCamForward: { value: new THREE.Vector3(0, 0, -1) },
        uCamRight: { value: new THREE.Vector3(1, 0, 0) },
        uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      },
      depthTest: false,
      depthWrite: false,
    });
  }

  setSize(width, height, pixelRatio) {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.pixelRatio = Math.min(pixelRatio || 1, 1.5);
    this.renderW = Math.max(2, Math.floor(this.width * this.pixelRatio));
    this.renderH = Math.max(2, Math.floor(this.height * this.pixelRatio));

    for (const t of Object.values(this.targets)) {
      if (t && t.dispose) t.dispose();
    }
    this.targets = {};

    const makeTarget = (w, h, depth) => {
      const rt = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        depthBuffer: depth,
        stencilBuffer: false,
      });
      rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
      rt.texture.generateMipmaps = false;
      rt.texture.wrapS = THREE.ClampToEdgeWrapping;
      rt.texture.wrapT = THREE.ClampToEdgeWrapping;
      return rt;
    };

    const W = this.renderW;
    const H = this.renderH;
    const hw = Math.max(2, Math.floor(W / 2));
    const hh = Math.max(2, Math.floor(H / 2));
    const qw = Math.max(2, Math.floor(W / 4));
    const qh = Math.max(2, Math.floor(H / 4));

    const sceneRT = makeTarget(W, H, true);
    sceneRT.depthTexture = new THREE.DepthTexture(W, H);
    sceneRT.depthTexture.type = THREE.UnsignedIntType;
    sceneRT.depthTexture.minFilter = THREE.NearestFilter;
    sceneRT.depthTexture.magFilter = THREE.NearestFilter;

    this.targets = {
      scene: sceneRT,
      bloomA: makeTarget(hw, hh, false),
      bloomB: makeTarget(hw, hh, false),
      bloomC: makeTarget(qw, qh, false),
      bloomD: makeTarget(qw, qh, false),
    };
    this.halfSize = [hw, hh];
    this.quarterSize = [qw, qh];
  }

  _quadPass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.quadCamera);
  }

  _blur(inputRT, outputRT, targetW, targetH, dx, dy, radius) {
    const u = this.blurMat.uniforms;
    u.tInput.value = inputRT.texture;
    u.uTexel.value.set(1 / targetW, 1 / targetH);
    u.uDirection.value.set(dx, dy);
    u.uRadius.value = radius;
    this._quadPass(this.blurMat, outputRT);
  }

  render(scene, camera, params) {
    const { level, time, exposure = 1.0, motionAmount = 0.0, sunDir, frozen = false } = params;
    const r = this.renderer;
    const T = this.targets;

    // 1. Main scene into the half-float HDR buffer with a depth texture.
    r.setRenderTarget(T.scene);
    r.clear();
    r.render(scene, camera);

    // 2. Bloom chain, only at LEVEL 9.
    if (level >= 9) {
      const b = this.brightMat.uniforms;
      b.tScene.value = T.scene.texture;
      this._quadPass(this.brightMat, T.bloomA);

      this._blur(T.bloomA, T.bloomB, this.halfSize[0], this.halfSize[1], 1, 0, 1.0);
      this._blur(T.bloomB, T.bloomA, this.halfSize[0], this.halfSize[1], 0, 1, 1.0);

      // Wide, faint glow at quarter resolution.
      this._blur(T.bloomA, T.bloomC, this.quarterSize[0], this.quarterSize[1], 1, 0, 2.3);
      this._blur(T.bloomC, T.bloomD, this.quarterSize[0], this.quarterSize[1], 0, 1, 2.3);
    }

    // 3. Final composite to the canvas.
    const u = this.finalMat.uniforms;
    u.tScene.value = T.scene.texture;
    u.tDepth.value = T.scene.depthTexture;
    u.tBloomA.value = T.bloomA.texture;
    u.tBloomD.value = T.bloomD.texture;
    u.uLevel.value = level;
    u.uTime.value = time;
    u.uExposure.value = exposure;
    u.uAspect.value = camera.aspect;
    u.uTanHalfFov.value = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    u.uMotionAmount.value = motionAmount;
    u.uFrame.value = this.frame;
    u.uSunDir.value.copy(sunDir);
    u.uCamPos.value.copy(camera.position);

    camera.getWorldDirection(this._v.forward);
    this._v.right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    this._v.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    u.uCamForward.value.copy(this._v.forward);
    u.uCamRight.value.copy(this._v.right);
    u.uCamUp.value.copy(this._v.up);

    if (!frozen) this.frame += 1;
    this._quadPass(this.finalMat, null);
    r.setRenderTarget(null);
  }
}
