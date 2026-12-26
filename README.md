# Fjord Strike

A procedural browser jet-combat game built with Three.js. It follows the worked example in the guide **“10 Prompts to Make Any Game Realistic”**: fly a jet through a golden-hour fjord, shoot down hunter drones, and step through ten visual levels from a flat prototype to a cinematic finish.

Everything in the scene is generated at runtime: the terrain, pines, sky, water, jet, drones, particles, sound and post effects. There are no 3D models, texture images or audio files. The UI fonts come from Fontsource npm packages and are bundled by Vite.

## Play online

Open **https://pixelpilotprograms.github.io/fjord-strike/** in a browser with WebGL 2. GitHub Pages serves the game. A GitHub Actions workflow builds and deploys it from `main` on every push.

## Run it

You need Node.js and npm.

```bash
npm install
npm run dev       # local dev server
npm run build     # production build in dist/
npm run preview   # serve the production build
```

Open the URL printed by Vite. The game needs WebGL 2 and starts in an attract-mode menu at visual level 9.

Optional URL parameters:

- `?level=0` starts on a chosen visual level (0–9).
- `?level=6&play=1` starts a run right away.
- `?touch=1` shows the mobile controls on any browser.

## Controls

| Input | Action |
| --- | --- |
| `A` / `D` or `←` / `→` | Bank and turn |
| `W` / `S` or `↑` / `↓` | Climb and dive |
| `Space` | Fire the cannon (every fifth shot is a homing rocket) |
| `Shift` | Afterburner |
| `0`–`9` | Switch visual level live, in the menu, in flight or while paused |
| `[` / `]` | Previous / next visual level |
| `P` or `Esc` | Pause and resume |
| `M` | Mute sound |
| `Enter` | Start a run, retry, or resume from pause |

On touch screens, mobile controls appear automatically while you fly: a thumb stick on the left (drag to bank, climb and dive), FIRE and BOOST buttons on the right, and a pause button in the top bar. Add `?touch=1` to the URL to show them on any browser.

## Gameplay

- Hunter drones arrive in endless waves. Each wave is harder than the last.
- The reticle locks the drone nearest to your nose and shows a lead marker. Cannons fire two hits to kill a basic drone; rockets deal splash damage.
- Quick kills build a combo multiplier. Your score, drones down, distance and best score are shown on the report screen.
- The best score is saved in `localStorage`.
- If the frame rate drops, the game lowers its internal render resolution, then recovers when there is headroom.

## Visual levels

Press any number key to compare levels instantly. Each level adds to the one before it.

| Level | Name | What it adds |
| --- | --- | --- |
| 0 | Bootstrap | Simple shapes, flat colours, no shadows or post effects |
| 1 | Procedural geometry | Ridged terrain, rock ledges, banks and instanced pines |
| 2 | Surface detail | Procedural rock, snow and shore detail; jet panel lines, rivets, soot and decals |
| 3 | Golden hour | Warm sun key, cool sky fill, real-time shadows and ACES tone mapping |
| 4 | Atmosphere | Scattering sky with a sun disc, plus depth-based aerial haze |
| 5 | Cloud layer | Lit, broken cloud deck at 850 m with moving cloud shadows |
| 6 | Open water | Wave scales, Fresnel reflections, sun glitter, shallow teal and foam line |
| 7 | GPU particles | One-draw-call particle pool for exhaust, tracers, rockets, fire, smoke, sparks and wingtip vapour |
| 8 | Speed and weight | Lagged, leaning chase camera, speed-based FOV, shake and depth-aware motion blur |
| 9 | Cinematic finish | HDR bloom, teal shadows, amber highlights, vignette, film grain and lens fringe |

## Project structure

```
index.html            page markup, menu, HUD and overlays
src/main.js           DOM, input, HUD, radar, targets and UI events
src/game.js           game loop, flight, weapons, drones, camera and state
src/world.js          terrain chunks, pines, sky shader, water shader and lights
src/aircraft.js       player jet levels, drone models and legacy projectiles
src/particles.js      GPU particle pool
src/post.js           HDR render target, bloom, haze, motion blur and final grade
src/shaderChunks.js   shared GLSL noise, fjord math, clouds and sky reflection
src/noise.js          seeded noise and terrain height functions
src/audio.js          procedural Web Audio sound
src/config.js         constants, level descriptions and palette
src/styles.css        base UI styles: stage, top bar, menu and in-flight HUD
src/styles-ui.css     level dock, overlays, toasts, touch controls, animations and responsive layout
public/favicon.svg    site icon
vite.config.js        Vite config with a relative base for GitHub Pages
.github/workflows/deploy.yml  builds the game and deploys it to GitHub Pages
```

## Credits

- Game concept and visual-level brief based on **“10 Prompts to Make Any Game Realistic”** by Adilet. Its worked example is a Three.js jet flying through a fjord and shooting drones.
- Built with [Three.js](https://threejs.org/) and [Vite](https://vite.dev/).
- UI fonts: **Barlow Condensed** and **IBM Plex Mono**, installed from [Fontsource](https://fontsource.org/) under the SIL Open Font License 1.1.
