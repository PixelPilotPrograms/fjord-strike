// Deterministic random numbers and terrain noise shared by the whole game.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

// Integer lattice hash -> [0, 1)
function hash2i(ix, iy) {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function valueNoise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = hash2i(ix, iy);
  const b = hash2i(ix + 1, iy);
  const c = hash2i(ix, iy + 1);
  const d = hash2i(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

// Fractal Brownian motion in [-1, 1].
export function fbm2(x, y, octaves = 4, lacunarity = 2.03, gain = 0.5) {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let px = x;
  let py = y;
  for (let i = 0; i < octaves; i += 1) {
    sum += amp * (valueNoise2(px, py) * 2 - 1);
    norm += amp;
    const nx = px * 0.8 - py * 0.6;
    const ny = px * 0.6 + py * 0.8;
    px = nx * lacunarity + 13.7;
    py = ny * lacunarity - 7.3;
    amp *= gain;
  }
  return sum / norm;
}

// Ridged multifractal in [0, 1]; sharp crests, good for fjord walls.
export function ridged2(x, y, octaves = 6, lacunarity = 2.07, gain = 0.52) {
  let amp = 0.55;
  let sum = 0;
  let norm = 0;
  let px = x;
  let py = y;
  let weight = 1;
  for (let i = 0; i < octaves; i += 1) {
    let n = valueNoise2(px, py) * 2 - 1;
    n = 1 - Math.abs(n);
    n *= n;
    n *= weight;
    weight = clamp(n * 1.8, 0.25, 1);
    sum += n * amp;
    norm += amp;
    const nx = px * 0.8 - py * 0.6;
    const ny = px * 0.6 + py * 0.8;
    px = nx * lacunarity + 5.9;
    py = ny * lacunarity + 11.1;
    amp *= gain;
  }
  return sum / norm;
}

// The fjord runs towards -Z. Its centre and half-width breathe slowly.
export function valleyCenter(z) {
  return (
    190 * Math.sin(z * 0.00115) +
    74 * Math.sin(z * 0.0031 + 1.3) +
    36 * Math.sin(z * 0.0074 + 0.4)
  );
}

export function valleyWidth(z) {
  return 268 + 52 * Math.sin(z * 0.0017 + 0.8) + 28 * Math.sin(z * 0.0043 - 0.6);
}

// Waterline sits a little outside the nominal valley half-width, on a low bank.
export function coastHalfWidth(z) {
  return valleyWidth(z) + 28;
}

// Height in metres. Water is at y = 0.
export function terrainHeight(x, z) {
  const cx = valleyCenter(z);
  const w = valleyWidth(z);
  const d = Math.abs(x - cx);
  if (d <= w) {
    const t = d / w;
    return -15 + 10.5 * t * t;
  }

  const s = d - w;
  if (s < 46) {
    // Gentle wet shoreline bank, with small bumps.
    return -8 + s * 0.36 + (valueNoise2(x * 0.05, z * 0.05) - 0.5) * 1.1;
  }

  const s2 = s - 46;
  const rise = clamp(s2 / 610, 0, 1);
  const cliff = Math.pow(rise, 0.6);
  const ridge = ridged2(x * 0.00135 + 4.1, z * 0.00135 - 2.7, 6);
  const ridge2 = ridged2(x * 0.0031 + 11.3, z * 0.0031 + 5.2, 5);
  const broad = fbm2(x * 0.00075 + 2.0, z * 0.00075 - 7.0, 4);
  const detailGate = smoothstep(0, 95, s2);

  let h =
    9.5 +
    cliff * 780 +
    (ridge * (95 + 560 * rise) + ridge2 * (32 + 165 * rise) + broad * 85 * rise) * detailGate;

  // Cut steep walls into ledges instead of one smooth fold.
  const terrace = 104;
  const q = Math.floor(h / terrace) * terrace + smoothstep(0.14, 0.88, (h / terrace) % 1) * terrace;
  h = lerp(h, q, 0.33 * Math.min(1, rise * 2.8));

  // A far range of taller peaks closes the horizon.
  const far = smoothstep(760, 1580, d);
  const back = ridged2(x * 0.00085 + 21.0, z * 0.00085 + 13.0, 5);
  h += far * (150 + 400 * back);

  return Math.min(h, 1420);
}

// Finite-difference normal, mostly used for forest placement.
export function terrainSlope(x, z, eps = 8) {
  const h = terrainHeight(x, z);
  const dx = (terrainHeight(x + eps, z) - terrainHeight(x - eps, z)) / (eps * 2);
  const dz = (terrainHeight(x, z + eps) - terrainHeight(x, z - eps)) / (eps * 2);
  return Math.sqrt(dx * dx + dz * dz);
}
