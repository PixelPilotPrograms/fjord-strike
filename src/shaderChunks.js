// GLSL snippets shared by the terrain, sky, water and composite shaders.

export const NOISE_GLSL = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2d(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  for (int i = 0; i < 4; i++) {
    sum += amp * vnoise(p);
    norm += amp;
    p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03 + vec2(17.1, 9.2);
    amp *= 0.5;
  }
  return sum / norm;
}

float fbm3(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  for (int i = 0; i < 3; i++) {
    sum += amp * vnoise(p);
    norm += amp;
    p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.07 + vec2(7.3, 3.1);
    amp *= 0.5;
  }
  return sum / norm;
}
`;

export const VALLEY_GLSL = /* glsl */ `
float valleyCenter(float z) {
  return 190.0 * sin(z * 0.00115) + 74.0 * sin(z * 0.0031 + 1.3) + 36.0 * sin(z * 0.0074 + 0.4);
}

float valleyWidth(float z) {
  return 268.0 + 52.0 * sin(z * 0.0017 + 0.8) + 28.0 * sin(z * 0.0043 - 0.6);
}

float coastHalfWidth(float z) {
  return valleyWidth(z) + 28.0;
}
`;

// Cloud field sampled on the horizontal plane at CLOUD_ALTITUDE.
export const CLOUD_GLSL = /* glsl */ `
float cloudField(vec2 worldXZ, float time) {
  // Phase offset puts a broken cluster over the opening stretch of the fjord.
  vec2 p = (worldXZ + vec2(-1800.0, 3000.0)) * 0.00042 + vec2(time * 0.0020, time * 0.0011);
  vec2 warp = vec2(fbm2d(p * 0.7 + 1.3), fbm2d(p * 0.7 + 8.1)) - 0.5;
  float base = fbm2d(p + warp * 0.62);
  float detail = fbm2d(p * 3.1 + warp * 1.2);
  float wisp = vnoise(p * 9.0 + warp * 2.0);
  return base * 0.78 + detail * 0.16 + wisp * 0.06;
}

float cloudCoverage(float field) {
  return smoothstep(0.43, 0.60, field);
}

float cloudShadowAt(vec2 worldXZ, float time, vec3 sunDir) {
  vec2 q = worldXZ + sunDir.xz * (850.0 / max(sunDir.y, 0.12));
  float field = cloudField(q, time);
  return 1.0 - 0.58 * cloudCoverage(field);
}
`;

// Compact analytic golden-hour sky used for reflections on water and metal.
export const SKY_ENV_GLSL = /* glsl */ `
vec3 skyGradient(vec3 d, vec3 sunDir) {
  float h = max(d.y, 0.0);
  float mu = max(dot(d, sunDir), 0.0);
  float azimuth = 0.5 + 0.5 * dot(normalize(d.xz + vec2(1e-5)), normalize(sunDir.xz));
  float low = pow(1.0 - h, 3.2);
  vec3 zenith = vec3(0.018, 0.065, 0.22);
  vec3 midSky = vec3(0.14, 0.27, 0.47);
  vec3 col = mix(zenith, midSky, pow(1.0 - h, 2.1));
  vec3 warmHorizon = vec3(0.86, 0.39, 0.16) * (0.56 + 0.56 * azimuth);
  vec3 coolHorizon = vec3(0.31, 0.34, 0.46);
  col = mix(col, mix(coolHorizon, warmHorizon, 0.32 + 0.68 * azimuth), low * 0.82);
  col += vec3(0.70, 0.30, 0.10) * pow(mu, 5.0) * 0.25;
  col += vec3(1.00, 0.50, 0.22) * pow(mu, 42.0) * 0.40;
  col += vec3(1.80, 0.84, 0.38) * pow(mu, 380.0) * 0.7;
  return col;
}
`;
