import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  SEED,
  CHUNK_LEN,
  CHUNKS_AHEAD,
  WORLD_HALF_WIDTH,
  SUN_DIR,
  CLOUD_ALTITUDE,
} from './config.js';
import {
  mulberry32,
  fbm2,
  ridged2,
  smoothstep,
  clamp,
  lerp,
  valleyCenter,
  valleyWidth,
  coastHalfWidth,
  terrainHeight,
  terrainSlope,
} from './noise.js';
import {
  NOISE_GLSL,
  VALLEY_GLSL,
  CLOUD_GLSL,
  SKY_ENV_GLSL,
} from './shaderChunks.js';

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAG = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform float uLevel;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uCamPos;

${NOISE_GLSL}
${CLOUD_GLSL}

void main() {
  vec3 d = normalize(vDir);
  float up = d.y;
  vec3 col;

  if (uLevel < 2.5) {
    // Simple flat-colour prototype sky.
    float t = clamp(up * 1.25 + 0.06, 0.0, 1.0);
    vec3 top = vec3(0.20, 0.43, 0.76);
    vec3 hor = vec3(0.66, 0.80, 0.88);
    col = mix(hor, top, pow(t, 0.62));
    if (up < 0.0) col = mix(hor, vec3(0.28, 0.40, 0.45), smoothstep(0.0, -0.2, up));
    gl_FragColor = vec4(col, 1.0);
    return;
  }

  float muRaw = dot(d, uSunDir);
  float mu = max(muRaw, 0.0);
  float h = max(up, 0.0);
  vec2 dxz = normalize(d.xz + vec2(1e-5));
  vec2 sxz = normalize(uSunDir.xz + vec2(1e-5));
  float azimuth = 0.5 + 0.5 * dot(dxz, sxz);

  // Rayleigh-like blue dome, warming into a Mie haze near the horizon.
  vec3 zenith = vec3(0.018, 0.068, 0.265);
  vec3 midSky = vec3(0.16, 0.34, 0.63);
  float hCurve = pow(1.0 - h, 1.85);
  col = mix(zenith, midSky, hCurve);

  // Ozone absorption keeps the zenith clean blue instead of yellow-green.
  float ozone = smoothstep(0.06, 0.62, h);
  col *= mix(vec3(1.02, 1.0, 0.98), vec3(0.86, 0.96, 1.14), ozone * 0.65);

  float horizon = pow(1.0 - h, 4.4);
  vec3 warmHorizon = vec3(1.10, 0.46, 0.18) * (0.52 + 0.74 * azimuth);
  vec3 coolHorizon = vec3(0.39, 0.40, 0.54) * (1.0 - 0.20 * azimuth);
  col = mix(col, mix(coolHorizon, warmHorizon, 0.20 + 0.80 * azimuth), horizon * 0.94);

  // Mie forward scattering around the low sun.
  float mie = pow(mu, 4.0) * 0.20 + pow(mu, 30.0) * 0.55 + pow(mu, 340.0) * 1.7;
  col += vec3(1.40, 0.58, 0.22) * mie;

  // Low horizon glow band.
  col += vec3(1.15, 0.48, 0.17) * pow(1.0 - abs(up), 18.0) * pow(mu, 1.6) * 0.42;

  if (uLevel >= 3.5) {
    // HDR sun disc.
    col += vec3(6.5, 3.3, 1.35) * smoothstep(0.99945, 0.99980, muRaw);
  } else {
    col += vec3(4.4, 2.3, 1.0) * smoothstep(0.9992, 0.99975, muRaw);
  }

  if (up < 0.0) {
    vec3 under = mix(vec3(0.22, 0.29, 0.38), vec3(0.52, 0.33, 0.22), azimuth * 0.55);
    col = mix(col, under, smoothstep(0.0, -0.12, up));
  }

  // Broken cloud deck at 850 m. Only from LEVEL 5.
  if (uLevel >= 4.5 && up > 0.010) {
    float travel = (${CLOUD_ALTITUDE.toFixed(1)} - uCamPos.y) / max(up, 0.010);
    if (travel > 0.0 && travel < 56000.0) {
      vec2 p = uCamPos.xz + d.xz * travel;
      float field = cloudField(p, uTime);
      float density = cloudCoverage(field);
      if (density > 0.002) {
        vec2 sunStep = normalize(uSunDir.xz + vec2(1e-5)) * 460.0;
        float towardSun = cloudField(p + sunStep, uTime);
        float lit = clamp(0.50 + (field - towardSun) * 8.5 + (field - 0.58) * 2.2, 0.0, 1.0);
        vec3 shade = vec3(0.16, 0.22, 0.35);
        vec3 warmLit = mix(vec3(0.84, 0.66, 0.54), vec3(1.95, 1.14, 0.66), lit);
        vec3 cloudCol = mix(shade, warmLit, smoothstep(0.18, 0.82, lit));
        cloudCol += vec3(2.4, 1.22, 0.50) * pow(mu, 8.0) * (1.0 - density) * 1.35;
        cloudCol += vec3(1.25, 0.55, 0.24) * pow(mu, 48.0) * 0.55;
        // Fade only right at the horizon; higher rays hit the deck closer to the camera.
        float edgeFade = smoothstep(0.012, 0.070, up);
        float alpha = density * edgeFade * 0.93;
        alpha *= 1.0 - 0.55 * smoothstep(0.9990, 0.9998, muRaw);
        col = mix(col, cloudCol, clamp(alpha, 0.0, 0.96));
      }
    }
  }

  // Dither the gradient so the 8-bit display does not band.
  col += (hash12(gl_FragCoord.xy) - 0.5) * 0.010;
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

const WATER_VERT = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATER_FRAG = /* glsl */ `
precision highp float;
varying vec3 vWorldPos;
uniform float uLevel;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uCamPos;

${NOISE_GLSL}
${VALLEY_GLSL}
${CLOUD_GLSL}
${SKY_ENV_GLSL}

float waveHeight(vec2 p, float t, float fade) {
  float h = 0.0;
  h += sin(dot(p, vec2(0.157, 0.098)) + t * 0.85) * 0.55;
  h += sin(dot(p, vec2(-0.20, 0.24)) + t * 0.60 + 1.3) * 0.32;
  h += sin(dot(p, vec2(0.79, -0.52)) + t * 1.85 + 0.7) * 0.20 * fade;
  h += sin(dot(p, vec2(0.42, 0.88)) + t * 2.40 + 2.0) * 0.11 * fade;
  h += (vnoise(p * 0.92 + vec2(t * 0.65, -t * 0.4)) - 0.5) * 0.38 * fade;
  return h;
}

void main() {
  vec3 wp = vWorldPos;
  vec3 toCam = uCamPos - wp;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);

  float cx = valleyCenter(wp.z);
  float cw = coastHalfWidth(wp.z);
  float shoreDist = abs(wp.x - cx) - cw;
  if (shoreDist > 26.0) discard;

  float shallow = 1.0 - smoothstep(0.0, 125.0, max(shoreDist, 0.0));

  // Levels 0-2: basic blue plane. Levels 3-5: calm Fresnel water.
  if (uLevel < 5.5) {
    if (uLevel < 2.5) {
      vec3 flatCol = mix(vec3(0.075, 0.31, 0.52), vec3(0.12, 0.40, 0.50), shallow);
      gl_FragColor = vec4(flatCol, 1.0);
      return;
    }
    vec3 deep = vec3(0.010, 0.062, 0.085);
    vec3 shal = vec3(0.045, 0.235, 0.235);
    vec3 base = mix(deep, shal, shallow);
    float micro = (vnoise(wp.xz * 0.22 + vec2(uTime * 0.45, -uTime * 0.3)) - 0.5) * 0.05;
    vec3 N = normalize(vec3(micro, 1.0, micro * 0.7));
    vec3 R = reflect(-V, N);
    R.y = abs(R.y);
    float F = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    vec3 refl = skyGradient(R, uSunDir);
    vec3 col = mix(base, refl, F * 0.92);
    float sunDot = max(dot(R, uSunDir), 0.0);
    col += vec3(1.8, 0.78, 0.30) * pow(sunDot, 160.0) * 1.6;
    gl_FragColor = vec4(col, 1.0);
    return;
  }

  // LEVEL 6: three wave scales, faded with distance so nothing flickers.
  float fadeSmall = 1.0 / (1.0 + dist * 0.0019);
  float eps = mix(2.2, 0.45, fadeSmall);
  float hC = waveHeight(wp.xz, uTime, fadeSmall);
  float hX = waveHeight(wp.xz + vec2(eps, 0.0), uTime, fadeSmall);
  float hZ = waveHeight(wp.xz + vec2(0.0, eps), uTime, fadeSmall);
  float amp = mix(0.34, 0.60, fadeSmall);
  vec3 N = normalize(vec3(-(hX - hC) / eps * amp, 1.0, -(hZ - hC) / eps * amp));

  float NdotV = max(dot(N, V), 0.0);
  float F = 0.02 + 0.98 * pow(1.0 - NdotV, 5.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);

  vec3 refl = skyGradient(R, uSunDir);

  // Reflect the cloud deck in the water.
  if (R.y > 0.02) {
    float tc = (${CLOUD_ALTITUDE.toFixed(1)} - wp.y) / max(R.y, 0.02);
    vec2 rcP = wp.xz + R.xz * min(tc, 12000.0);
    float cf = cloudCoverage(cloudField(rcP, uTime));
    vec3 cloudRefl = mix(vec3(0.42, 0.47, 0.60), vec3(1.42, 0.92, 0.60), 0.68);
    refl = mix(refl, cloudRefl, cf * smoothstep(0.02, 0.30, R.y) * 0.72);
  }

  // Dark fjord walls reflected when looking sideways at a low angle.
  float horizSide = abs(R.x) / max(length(R.xz), 0.001);
  float wallMix = smoothstep(0.36, 0.88, horizSide) * (1.0 - smoothstep(0.045, 0.34, R.y));
  float sunSide = -sign(uSunDir.x);
  vec3 wallCol = mix(vec3(0.032, 0.045, 0.052), vec3(0.24, 0.17, 0.12), 0.22 + 0.22 * (R.x / max(abs(R.x), 0.001)) * sunSide);
  refl = mix(refl, wallCol, wallMix * 0.78);

  // Cloud shadows and the shadow of the shoreline.
  float shadow = cloudShadowAt(wp.xz, uTime, uSunDir);
  float shoreClose = smoothstep(46.0, -10.0, shoreDist);
  shadow *= 1.0 - 0.36 * shoreClose;
  refl *= mix(0.76, 1.0, shadow);

  vec3 deep = vec3(0.006, 0.040, 0.054);
  vec3 shal = vec3(0.026, 0.185, 0.175);
  float bodyMix = shallow * (0.72 + 0.28 * vnoise(wp.xz * 0.035 + uTime * 0.05));
  vec3 body = mix(deep, shal, bodyMix);
  vec3 col = mix(body, refl, F);

  // Sun glitter: broad path plus HDR sparkles.
  float sunDot = max(dot(R, uSunDir), 0.0);
  float g1 = vnoise(wp.xz * 0.75 + vec2(uTime * 1.7, -uTime * 1.1));
  float g2 = vnoise(wp.xz * 2.30 - vec2(uTime * 2.2, -uTime * 1.4));
  float glitter = smoothstep(0.80, 0.97, g1 * 0.62 + g2 * 0.46) * pow(sunDot, 14.0);
  glitter *= 1.0 - smoothstep(600.0, 2500.0, dist);
  col += vec3(8.0, 3.8, 1.6) * pow(sunDot, 640.0) * 3.0 * shadow;
  col += vec3(6.5, 3.0, 1.25) * glitter * 1.55 * shadow;
  col += vec3(1.7, 0.74, 0.30) * pow(sunDot, 26.0) * 0.22 * shadow;

  // Thin, broken foam line at the shoreline.
  float foamBand = 1.0 - smoothstep(0.0, 15.0, -shoreDist);
  float foamNoise = fbm3(vec2(wp.x * 0.16, wp.z * 0.11) + vec2(uTime * 0.14, -uTime * 0.10));
  float foamMask = smoothstep(0.46, 0.72, foamNoise + foamBand * 0.26);
  float foam = clamp(foamBand * foamMask * (0.55 + 0.45 * foamBand), 0.0, 1.0);
  float foamOuter = smoothstep(0.58, 0.85, foamNoise) * (1.0 - smoothstep(0.0, 9.0, -shoreDist)) * 0.55;
  foam = max(foam, foamOuter);
  vec3 foamCol = vec3(0.86, 0.90, 0.88) * (0.55 + 0.50 * shadow);
  col = mix(col, foamCol, foam);

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

const TERRAIN_VERT = /* glsl */ `
attribute vec3 aColor;
attribute vec3 aMask;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec3 vBaseCol;
varying vec3 vMask;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vBaseCol = aColor;
  vMask = aMask;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const TERRAIN_FRAG = /* glsl */ `
precision highp float;
varying vec3 vWorldPos;
varying vec3 vNormalW;
varying vec3 vBaseCol;
varying vec3 vMask;
uniform float uLevel;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uCamPos;

${NOISE_GLSL}
${CLOUD_GLSL}

void main() {
  vec3 P = vWorldPos;
  vec3 N = normalize(vNormalW);
  vec3 toCam = uCamPos - P;
  float dist = length(toCam);
  vec3 V = toCam / max(dist, 0.001);
  vec3 base = vBaseCol;

  // LEVEL 0: flat, untextured prototype bands.
  if (uLevel < 0.5) {
    float band = smoothstep(30.0, 560.0, P.y);
    vec3 flatCol = mix(vec3(0.050, 0.17, 0.10), vec3(0.42, 0.45, 0.47), band);
    flatCol = mix(flatCol, vec3(0.34, 0.42, 0.46), smoothstep(640.0, 1050.0, P.y));
    float ndl = max(dot(N, normalize(vec3(0.45, 0.75, 0.30))), 0.0);
    flatCol *= 0.55 + 0.68 * ndl;
    gl_FragColor = vec4(flatCol, 1.0);
    return;
  }

  // LEVEL 2+: procedural surface detail projected from three sides.
  if (uLevel >= 1.5) {
    vec3 an = abs(N);
    an /= max(an.x + an.y + an.z, 0.0001);
    float fineFade = mix(0.25, 1.0, 1.0 / (1.0 + dist * 0.0022));
    float dFine =
      an.x * vnoise(P.zy * 0.62 + 3.1) +
      an.y * vnoise(P.xz * 0.62 - 7.4) +
      an.z * vnoise(P.xy * 0.62 + 11.7);
    float dMid =
      an.x * fbm3(P.zy * 0.085 + 1.9) +
      an.y * fbm3(P.xz * 0.085 + 8.3) +
      an.z * fbm3(P.xy * 0.085 + 4.6);
    float dWide = fbm3(P.xz * 0.0065 + P.y * 0.011);

    float snowAmt = clamp(vMask.x, 0.0, 1.0);
    float grassAmt = clamp(vMask.y, 0.0, 1.0);
    float wetAmt = clamp(vMask.z, 0.0, 1.0);

    // Flat broken rock faces: strata bands plus straight hairline cracks.
    float strata = sin(P.y * 0.40 + dWide * 7.0) * 0.5 + 0.5;
    float crackSeed = vnoise(vec2(P.x * 0.085 + P.z * 0.062, P.y * 0.31 + P.z * 0.048));
    float crackSeed2 = vnoise(vec2(P.z * 0.14 + P.x * 0.022, P.y * 0.21 - P.x * 0.037));
    float crack = (1.0 - smoothstep(0.0, 0.050, abs(crackSeed - 0.5)));
    crack += (1.0 - smoothstep(0.0, 0.032, abs(crackSeed2 - 0.5))) * 0.55;
    float fracture = smoothstep(0.58, 0.74, dMid) * 0.28;

    vec3 rock = base;
    rock *= 0.82 + 0.34 * dMid + 0.16 * dFine * fineFade;
    rock *= mix(0.83, 1.08, strata);
    rock *= 1.0 - clamp(crack, 0.0, 1.0) * 0.30 * (1.0 - snowAmt * 0.85);
    rock *= 1.0 - fracture;

    vec3 grass = base * (0.80 + 0.44 * dMid + 0.15 * dFine * fineFade);
    vec3 snow = base * (0.94 + 0.10 * dMid + 0.045 * dFine * fineFade);

    vec3 col = rock;
    col = mix(col, grass, grassAmt);
    col = mix(col, snow, snowAmt);

    // Wet shore: darker, smoother, with a patchy sheen.
    float wetPatch = smoothstep(0.35, 0.70, fbm3(P.xz * 0.12 + 3.7));
    vec3 wetCol = base * (0.62 + 0.28 * dMid + 0.20 * wetPatch);
    col = mix(col, wetCol, wetAmt);
    base = col;
    an = normalize(vec3(an.x, an.y, an.z));
  }

  float cloudShadow = 1.0;
  if (uLevel >= 4.5) {
    cloudShadow = cloudShadowAt(P.xz, uTime, uSunDir);
  }

  // Levels 1-2: clean daylight, no golden hour yet.
  if (uLevel < 2.5) {
    float ndl = max(dot(N, normalize(vec3(0.42, 0.72, 0.36))), 0.0);
    vec3 daylight = vec3(1.00, 0.97, 0.91) * 1.55;
    vec3 skylight = vec3(0.46, 0.60, 0.78) * 0.70;
    vec3 col = base * (daylight * ndl + skylight * (0.42 + 0.58 * max(N.y, 0.0)) + skylight * 0.22);
    gl_FragColor = vec4(col, 1.0);
    return;
  }

  // LEVEL 3+: one warm key light, cool sky fill, long mountain shadows by normal.
  float ndl = max((dot(N, uSunDir) + 0.10) / 1.10, 0.0);
  ndl *= cloudShadow;
  vec3 direct = uSunColor * ndl;

  float upness = 0.5 + 0.5 * N.y;
  float snowAmt = clamp(vMask.x, 0.0, 1.0);
  float grassAmt = clamp(vMask.y, 0.0, 1.0);
  float wetAmt = clamp(vMask.z, 0.0, 1.0);
  vec3 ambient = uSkyColor * (0.40 + 0.60 * upness);
  ambient *= mix(0.72, 1.0, cloudShadow);
  ambient += vec3(0.045, 0.030, 0.020) * (1.0 - upness) * (0.4 + 0.6 * cloudShadow);

  vec3 col = base * (direct + ambient);

  // Subtle grazing reflection on snow and wet shoreline.
  float fres = pow(1.0 - max(dot(N, V), 0.0), 4.0);
  col += uSkyColor * fres * (snowAmt * 0.20 + wetAmt * 0.30);

  // Atmospheric aerial fade is added in the composite pass from the depth buffer.
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

export class FjordWorld {
  constructor(scene, renderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.level = 9;
    this.time = 0;
    this.chunks = new Map();

    this.sunDir = new THREE.Vector3(...SUN_DIR).normalize();
    this.shared = {
      uTime: { value: 0 },
      uLevel: { value: 9 },
      uSunDir: { value: this.sunDir.clone() },
      uCamPos: { value: new THREE.Vector3(0, 70, 0) },
      uSunColor: { value: new THREE.Color(1.0, 0.64, 0.37).multiplyScalar(2.35) },
      uSkyColor: { value: new THREE.Color(0.17, 0.29, 0.52).multiplyScalar(0.95) },
    };

    this._buildLights();
    this._buildSky();
    this._buildWater();
    this._buildTreeAssets();

    this.setLevel(9, true);
    this._ensureChunks(new THREE.Vector3(valleyCenter(-40), 74, -40));
  }

  _buildLights() {
    this.sunLight = new THREE.DirectionalLight(0xffbd82, 3.2);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    const sc = this.sunLight.shadow.camera;
    sc.near = 1;
    sc.far = 300;
    sc.left = -30;
    sc.right = 30;
    sc.top = 30;
    sc.bottom = -30;
    this.sunLight.shadow.bias = -0.0006;
    this.sunLight.shadow.normalBias = 0.05;

    this.fillLight = new THREE.DirectionalLight(0x8fb9e6, 1.05);
    this.fillLight.position.set(0.45, 0.7, 1.0);

    this.hemiLight = new THREE.HemisphereLight(0x8cb9ef, 0x35261b, 1.25);
    this.ambientLight = new THREE.AmbientLight(0x55708c, 0.35);

    this.scene.add(
      this.sunLight,
      this.sunLight.target,
      this.fillLight,
      this.hemiLight,
      this.ambientLight,
    );
  }

  _buildSky() {
    const geo = new THREE.SphereGeometry(1, 48, 32);
    const mat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        uLevel: this.shared.uLevel,
        uTime: this.shared.uTime,
        uSunDir: this.shared.uSunDir,
        uCamPos: this.shared.uCamPos,
      },
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
    });
    this.sky = new THREE.Mesh(geo, mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -100;
    this.scene.add(this.sky);
  }

  _buildWater() {
    const geo = new THREE.PlaneGeometry(5600, 6200, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      uniforms: {
        uLevel: this.shared.uLevel,
        uTime: this.shared.uTime,
        uSunDir: this.shared.uSunDir,
        uCamPos: this.shared.uCamPos,
      },
    });
    this.water = new THREE.Mesh(geo, mat);
    this.water.frustumCulled = false;
    this.water.position.set(0, 0, -2300);
    this.scene.add(this.water);
  }

  _buildTreeAssets() {
    const trunk = new THREE.CylinderGeometry(0.016, 0.030, 0.30, 6);
    trunk.translate(0, 0.15, 0);
    this.trunkGeo = trunk;

    const coneA = new THREE.ConeGeometry(0.150, 0.46, 7);
    coneA.translate(0, 0.37, 0);
    const coneB = new THREE.ConeGeometry(0.115, 0.39, 7);
    coneB.translate(0, 0.60, 0);
    const coneC = new THREE.ConeGeometry(0.078, 0.35, 7);
    coneC.translate(0, 0.83, 0);
    this.foliageGeo = mergeGeometries([coneA, coneB, coneC], false);
    coneA.dispose();
    coneB.dispose();
    coneC.dispose();

    this.trunkMat = new THREE.MeshStandardMaterial({
      color: 0x2b1c12,
      roughness: 1.0,
      metalness: 0.0,
    });
    this.foliageMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0.0,
      flatShading: true,
    });
  }

  setLevel(level, initial = false) {
    this.level = level;
    this.shared.uLevel.value = level;

    for (const chunk of this.chunks.values()) {
      chunk.trees.visible = level >= 1;
      chunk.trunks.visible = level >= 1;
    }

    // Shared lights for the standard-material jet, drones and trees.
    if (level >= 3) {
      this.sunLight.color.set(0xffb877);
      this.sunLight.intensity = 2.55;
      this.hemiLight.color.set(0x86b6f0);
      this.hemiLight.groundColor.set(0x3a291c);
      this.hemiLight.intensity = 1.05;
      this.fillLight.color.set(0x8fb9e6);
      this.fillLight.intensity = 1.35;
      this.ambientLight.intensity = 0.38;
    } else {
      this.sunLight.color.set(0xfff5e8);
      this.sunLight.intensity = 2.5;
      this.hemiLight.color.set(0xa9c8ee);
      this.hemiLight.groundColor.set(0x4a4037);
      this.hemiLight.intensity = 1.55;
      this.fillLight.color.set(0xb7cdea);
      this.fillLight.intensity = 0.65;
      this.ambientLight.intensity = 0.42;
    }

    this.sunLight.castShadow = level >= 3;
    this.fillLight.visible = level >= 1;
    this.hemiLight.visible = level >= 1;
    this.ambientLight.visible = level >= 1;

    if (!initial) {
      // Fresh level: materials recompile on their own (uLevel is a uniform).
      this.scene.updateMatrixWorld();
    }
  }

  _ensureChunks(playerPos) {
    const centerK = Math.max(0, Math.floor(-playerPos.z / CHUNK_LEN));
    const first = Math.max(0, centerK - 1);
    const last = centerK + CHUNKS_AHEAD;
    for (let k = first; k <= last; k += 1) {
      if (!this.chunks.has(k)) this._addChunk(k);
    }
    for (const k of [...this.chunks.keys()]) {
      if (k < first) this._removeChunk(k);
    }
  }

  _addChunk(k) {
    const group = new THREE.Group();
    group.name = `fjord-chunk-${k}`;
    const zStart = -k * CHUNK_LEN;
    const zEnd = zStart - CHUNK_LEN;

    const segX = 150;
    const segZ = 48;
    const nx = segX + 1;
    const nz = segZ + 1;
    const dx = (WORLD_HALF_WIDTH * 2) / segX;
    const dz = CHUNK_LEN / segZ;
    const count = nx * nz;

    const positions = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);

    for (let j = 0; j < nz; j += 1) {
      const z = zStart - j * dz;
      for (let i = 0; i < nx; i += 1) {
        const x = -WORLD_HALF_WIDTH + i * dx;
        const idx = j * nx + i;
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = terrainHeight(x, z);
        positions[idx * 3 + 2] = z;
        uvs[idx * 2] = i / segX;
        uvs[idx * 2 + 1] = j / segZ;
      }
    }

    const indices = new Uint32Array(segX * segZ * 6);
    let p = 0;
    for (let j = 0; j < segZ; j += 1) {
      for (let i = 0; i < segX; i += 1) {
        const a = j * nx + i;
        const b = a + 1;
        const c = a + nx;
        const d = c + 1;
        indices[p++] = a;
        indices[p++] = b;
        indices[p++] = c;
        indices[p++] = b;
        indices[p++] = d;
        indices[p++] = c;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.computeVertexNormals();

    const normals = geo.getAttribute('normal');
    const colors = new Float32Array(count * 3);
    const masks = new Float32Array(count * 3);

    for (let v = 0; v < count; v += 1) {
      const x = positions[v * 3];
      const y = positions[v * 3 + 1];
      const z = positions[v * 3 + 2];
      const ny = normals.getY(v);
      const slope = 1 - ny;

      const nLow = fbm2(x * 0.0045 + 3.1, z * 0.0045 - 1.7, 3);
      const nMid = fbm2(x * 0.015 - 9.2, z * 0.015 + 4.4, 2);
      const nStrata = ridged2(x * 0.006 + 1.3, z * 0.006 + 8.2, 3);

      const snowline = 425 + nLow * 135;
      let snow = smoothstep(snowline - 55, snowline + 95, y) * smoothstep(0.72, 0.34, slope);
      snow = Math.max(snow, smoothstep(820, 1010, y) * smoothstep(0.86, 0.55, slope) * 0.85);

      let grass = smoothstep(0.66, 0.84, ny) * smoothstep(520, 310, y) * (0.62 + 0.38 * nLow + 0.25 * nMid);
      grass = clamp(grass, 0, 1) * (1 - smoothstep(snowline - 80, snowline + 10, y) * 0.9);

      const wet = clamp(1 - smoothstep(2, 26, y + nMid * 5.0), 0, 1);

      // Rock palette: warm brown on sunlit bands, cool slate in the cracks.
      const warmMix = clamp(0.5 + 0.45 * nLow + 0.25 * nMid, 0, 1);
      let r = lerp(0.145, 0.225, warmMix);
      let g = lerp(0.150, 0.168, warmMix);
      let b = lerp(0.158, 0.126, warmMix);
      const rockShade = 0.82 + 0.24 * nStrata + 0.08 * nMid;
      r *= rockShade;
      g *= rockShade;
      b *= rockShade;

      // Grass and forest floor, kept dark and saturated.
      const gMix = clamp(0.5 + 0.5 * nMid + 0.25 * nLow, 0, 1);
      let gr = lerp(0.042, 0.095, gMix);
      let gg = lerp(0.092, 0.145, gMix);
      let gb = lerp(0.036, 0.048, gMix);

      // Snow, bright but never flat white.
      const sn = 0.80 + 0.06 * nLow;
      let sr = sn * 0.96;
      let sg = sn * 0.985;
      let sb = sn * 1.03;

      // Wet shore: dark slate with a warm muddy edge.
      const wr = 0.045 + 0.02 * nMid;
      const wg = 0.050 + 0.018 * nMid;
      const wb = 0.046 + 0.012 * nMid;

      r = lerp(lerp(r, gr, grass), wr, wet * 0.92);
      g = lerp(lerp(g, gg, grass), wg, wet * 0.92);
      b = lerp(lerp(b, gb, grass), wb, wet * 0.92);

      r = lerp(r, sr, snow);
      g = lerp(g, sg, snow);
      b = lerp(b, sb, snow);

      colors[v * 3] = r;
      colors[v * 3 + 1] = g;
      colors[v * 3 + 2] = b;
      masks[v * 3] = snow;
      masks[v * 3 + 1] = grass * (1 - snow);
      masks[v * 3 + 2] = wet * (1 - snow);
    }

    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aMask', new THREE.BufferAttribute(masks, 3));

    const mat = new THREE.ShaderMaterial({
      vertexShader: TERRAIN_VERT,
      fragmentShader: TERRAIN_FRAG,
      uniforms: {
        uLevel: this.shared.uLevel,
        uTime: this.shared.uTime,
        uSunDir: this.shared.uSunDir,
        uSunColor: this.shared.uSunColor,
        uSkyColor: this.shared.uSkyColor,
        uCamPos: this.shared.uCamPos,
      },
    });
    const terrain = new THREE.Mesh(geo, mat);
    terrain.frustumCulled = false;
    group.add(terrain);

    // --- Instanced pine forest ---
    const rand = mulberry32(SEED + k * 7919 + 13);
    const maxTrees = 200;
    const placements = [];
    let tries = 0;
    while (placements.length < maxTrees && tries < 9000) {
      tries += 1;
      const x = (rand() * 2 - 1) * 1500;
      const z = zStart - rand() * CHUNK_LEN;
      const cx = valleyCenter(z);
      const w = valleyWidth(z);
      if (Math.abs(x - cx) < w + 52) continue;
      const h = terrainHeight(x, z);
      if (h < 8 || h > 620) continue;
      const slope = terrainSlope(x, z, 8);
      if (slope > 1.6) continue;
      const forest = fbm2(x * 0.004 + 9.1, z * 0.004 - 3.3, 3);
      if (forest < -0.06) continue;
      placements.push({ x, y: h, z, rand: rand() });
    }

    const n = placements.length;
    const trunks = new THREE.InstancedMesh(this.trunkGeo, this.trunkMat, n);
    const trees = new THREE.InstancedMesh(this.foliageGeo, this.foliageMat, n);
    trunks.frustumCulled = false;
    trees.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (let i = 0; i < n; i += 1) {
      const t = placements[i];
      const r1 = t.rand;
      const r2 = mulberry32(Math.floor(t.x * 71 + t.z * 37 + 31))();
      const r3 = mulberry32(Math.floor(t.x * 13 - t.z * 53 + 97))();
      const height = 15.0 + r1 * 9.6; // 15-25 m tall
      const width = height * (0.82 + r2 * 0.28);
      dummy.position.set(t.x, t.y - 0.45, t.z);
      dummy.rotation.set(0, r3 * Math.PI * 2, 0);
      dummy.scale.set(width, height, width);
      dummy.updateMatrix();
      trees.setMatrixAt(i, dummy.matrix);
      trunks.setMatrixAt(i, dummy.matrix);

      const tint = 0.72 + r2 * 0.50;
      color.setRGB(0.050 * tint + r3 * 0.018, 0.128 * tint, 0.055 * tint + (1 - r3) * 0.016);
      trees.setColorAt(i, color);
    }
    trees.instanceMatrix.needsUpdate = true;
    trunks.instanceMatrix.needsUpdate = true;
    if (trees.instanceColor) trees.instanceColor.needsUpdate = true;

    trees.visible = this.level >= 1;
    trunks.visible = this.level >= 1;
    group.add(trunks, trees);

    this.scene.add(group);
    this.chunks.set(k, { group, terrain, trees, trunks, zStart, zEnd });
  }

  _removeChunk(k) {
    const chunk = this.chunks.get(k);
    if (!chunk) return;
    this.scene.remove(chunk.group);
    chunk.terrain.geometry.dispose();
    chunk.terrain.material.dispose();
    chunk.trees.dispose();
    chunk.trunks.dispose();
    this.chunks.delete(k);
  }

  update(time, camera, playerPos) {
    this.time = time;
    this.shared.uTime.value = time;
    this.shared.uCamPos.value.copy(camera.position);

    this.sky.position.copy(camera.position);
    this.water.position.set(0, 0, camera.position.z - 2300);

    this._ensureChunks(playerPos);

    this.sunLight.position.copy(playerPos).addScaledVector(this.sunDir, 160);
    this.sunLight.target.position.copy(playerPos);
    this.sunLight.target.updateMatrixWorld();
  }

  dispose() {
    for (const k of [...this.chunks.keys()]) this._removeChunk(k);
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.water.geometry.dispose();
    this.water.material.dispose();
    this.trunkGeo.dispose();
    this.foliageGeo.dispose();
    this.trunkMat.dispose();
    this.foliageMat.dispose();
  }
}

export { terrainHeight, valleyCenter, valleyWidth, coastHalfWidth };
