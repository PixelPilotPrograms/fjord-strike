// Shared constants for Fjord Strike.
export const SEED = 1907;
export const FIXED_DT = 1 / 60;

// World scale (metres).
export const CHUNK_LEN = 900;
export const CHUNKS_AHEAD = 5;
export const WORLD_HALF_WIDTH = 1800;

// Sun sits ahead-right, 17 degrees above the horizon, in the open fjord gap.
export const SUN_DIR = [0.300, 0.300, -0.906];
export const CLOUD_ALTITUDE = 850;

export const LEVELS = [
  {
    id: 0,
    code: 'BOOT',
    name: 'Bootstrap',
    short: 'Flat prototype',
    desc: 'Simple shapes and flat colours. No shadows, haze, water shader or post effects.',
  },
  {
    id: 1,
    code: 'GEO',
    name: 'Procedural geometry',
    short: 'Sculpted fjord',
    desc: 'Ridged six-octave terrain, rock ledges, shoreline banks and an instanced pine forest.',
  },
  {
    id: 2,
    code: 'PBR',
    name: 'Surface detail',
    short: 'Rock, snow, metal',
    desc: 'Procedural rock strata, cracks, snow grain and wet shores. Panel lines, rivets, soot and “07” on the jet.',
  },
  {
    id: 3,
    code: 'SUN',
    name: 'Golden hour',
    short: 'Warm sun, cool sky',
    desc: 'One warm key light, cool sky fill, near shadows and ACES tone mapping with one exposure.',
  },
  {
    id: 4,
    code: 'AIR',
    name: 'Atmosphere',
    short: 'Scattering sky + haze',
    desc: 'Rayleigh and Mie scattering sky with ozone. Depth-based aerial haze, four times thicker than real air.',
  },
  {
    id: 5,
    code: 'CLD',
    name: 'Cloud layer',
    short: 'Lit cloud deck',
    desc: 'Broken clouds at 850 m with rough edges, sunlit rims, blue-grey bases and moving shadows on the fjord.',
  },
  {
    id: 6,
    code: 'SEA',
    name: 'Open water',
    short: 'Fresnel fjord water',
    desc: 'Three wave scales, Fresnel sky and wall reflections, sun glitter, shallow teal and a broken foam line at the shore.',
  },
  {
    id: 7,
    code: 'VFX',
    name: 'GPU particles',
    short: '9,000 particle pool',
    desc: 'One draw call for engine exhaust, tracers, every fifth-shot rockets, fire, smoke, sparks and wingtip vapour.',
  },
  {
    id: 8,
    code: 'SPD',
    name: 'Speed and weight',
    short: 'Lag, lean and blur',
    desc: 'The chase camera lags, leans half as much, sees 7° wider at full speed and shakes slightly. Depth-aware motion blur.',
  },
  {
    id: 9,
    code: 'FILM',
    name: 'Cinematic finish',
    short: 'Bloom + teal/amber grade',
    desc: 'Dual-radius bloom from HDR highlights, teal shadows, amber highlights, soft vignette, fine grain and corner lens fringe.',
  },
];

export const LEVEL_COUNT = LEVELS.length;

export const PALETTE = {
  ink: '#071318',
  inkSoft: '#0d2229',
  frost: '#edf7f3',
  mist: '#9db9b8',
  cyan: '#84e6dc',
  amber: '#ffb255',
  coral: '#ff6b50',
  deep: '#0c352f',
  /* linear-light reference values from the guide */
  grass: 0.08,
  rock: 0.2,
  snow: 0.8,
};
