import * as THREE from 'three';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-700-italic.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './styles.css';
import './styles-ui.css';
import { LEVELS, LEVEL_COUNT } from './config.js';
import { clamp, valleyCenter, valleyWidth } from './noise.js';
import { FjordStrike } from './game.js';

const $ = (id) => document.getElementById(id);
const pad2 = (n) => String(n).padStart(2, '0');
const params = new URLSearchParams(window.location.search);
const parsedLevel = Number.parseInt(params.get('level') ?? '9', 10);
const initialLevel = Number.isFinite(parsedLevel) ? clamp(parsedLevel, 0, LEVEL_COUNT - 1) : 9;

const el = {
  app: $('app'),
  canvas: $('game'),
  boot: $('boot'),
  bootError: $('boot-error'),
  menu: $('menu'),
  hud: $('hud'),
  pause: $('pause'),
  gameover: $('gameover'),
  startBtn: $('start-btn'),
  soundToggle: $('sound-toggle'),
  pauseToggle: $('pause-toggle'),
  againBtn: $('again-btn'),
  resumeBtn: $('resume-btn'),
  restartPauseBtn: $('restart-pause-btn'),
  quitBtn: $('quit-btn'),
  toMenuBtn: $('to-menu-btn'),
  pips: $('level-pips'),
  prev: $('dock-prev'),
  next: $('dock-next'),
  dockCode: $('dock-level-code'),
  dockName: $('dock-level-name'),
  pauseLevelName: $('pause-level-name'),
  menuCode: $('menu-level-code'),
  menuNumber: $('menu-level-number'),
  menuName: $('menu-level-name'),
  menuDesc: $('menu-level-desc'),
  ticks: $('readout-ticks'),
  targetLayer: $('target-layer'),
  reticle: $('reticle'),
  reticleLabel: $('reticle-label'),
  leadMarker: $('lead-marker'),
  warning: $('warning'),
  feed: $('feed'),
  damageFlash: $('damage-flash'),
  score: $('hud-score'),
  scoreCard: document.querySelector('.hud-score'),
  combo: $('hud-combo'),
  wave: $('hud-wave'),
  hullNum: $('hud-hull-num'),
  hullFill: $('hud-hull-fill'),
  hullCard: document.querySelector('.hud-hull'),
  kills: $('hud-kills'),
  distance: $('hud-distance'),
  speed: $('hud-speed'),
  alt: $('hud-alt'),
  throttle: $('hud-throttle'),
  throttleCell: document.querySelector('.data-thr'),
  radar: $('radar'),
  radarCtx: $('radar').getContext('2d'),
  overScore: $('over-score'),
  overKills: $('over-kills'),
  overDistance: $('over-distance'),
  overBest: $('over-best'),
  overSub: $('over-sub'),
  newBest: $('new-best'),
  toastLayer: $('toast-layer'),
  touchStick: $('touch-stick'),
  stickKnob: $('stick-knob'),
};

// Touch controls show on phones and tablets. Add ?touch=1 to force them on any browser.
const hasTouch =
  params.get('touch') === '1' ||
  window.matchMedia('(pointer: coarse)').matches ||
  (navigator.maxTouchPoints || 0) > 0;
if (hasTouch) document.body.classList.add('has-touch');

// ---------------------------------------------------------------------------
// Level selector UI
// ---------------------------------------------------------------------------

const pipEls = [];
for (let i = 0; i < LEVEL_COUNT; i += 1) {
  const info = LEVELS[i];
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pip';
  btn.dataset.level = String(i);
  btn.textContent = String(i);
  btn.title = `${info.id} · ${info.name} — ${info.short}`;
  btn.setAttribute('aria-label', `Set visual level ${info.id}: ${info.name}. ${info.desc}`);
  btn.addEventListener('click', () => setLevel(i, { announce: true }));
  el.pips.appendChild(btn);
  pipEls.push(btn);
}

const tickEls = [];
for (let i = 0; i < LEVEL_COUNT; i += 1) {
  const tick = document.createElement('i');
  el.ticks.appendChild(tick);
  tickEls.push(tick);
}

function updateLevelUI() {
  const level = game ? game.level : initialLevel;
  const info = LEVELS[level];
  el.menuCode.textContent = `LV ${pad2(level)} / ${info.code}`;
  el.menuNumber.textContent = pad2(level);
  el.menuName.textContent = info.name;
  el.menuDesc.textContent = info.desc;
  el.dockCode.textContent = `LV ${pad2(level)}`;
  el.dockName.textContent = info.name.toUpperCase();
  el.pauseLevelName.textContent = `${pad2(level)} · ${info.name}`;
  pipEls.forEach((pip, i) => {
    pip.classList.toggle('is-active', i === level);
    pip.classList.toggle('is-past', i < level);
    pip.setAttribute('aria-pressed', i === level ? 'true' : 'false');
  });
  tickEls.forEach((tick, i) => {
    tick.classList.toggle('active', i === level);
    tick.classList.toggle('past', i < level);
  });
}

function setLevel(n, { announce = false, silent = false } = {}) {
  if (!game) return;
  const next = clamp(Math.round(n), 0, LEVEL_COUNT - 1);
  game.setLevel(next);
  updateLevelUI();
  if (announce) {
    const info = LEVELS[next];
    showToast(
      `LEVEL ${pad2(info.id)} · ${info.code}`,
      `${info.name.toUpperCase()} — ${info.short.toUpperCase()}`,
      info.id >= 6 ? 'amber' : 'cyan',
    );
    if (!silent) game.audio.ui();
  }
}

// ---------------------------------------------------------------------------
// Toasts, feed, mode switching
// ---------------------------------------------------------------------------

function showToast(title, sub = '', tone = 'cyan') {
  const toast = document.createElement('div');
  toast.className = `toast toast-${tone}`;
  const strong = document.createElement('strong');
  strong.textContent = title;
  toast.appendChild(strong);
  if (sub) {
    const span = document.createElement('span');
    span.textContent = sub;
    toast.appendChild(span);
  }
  el.toastLayer.appendChild(toast);
  while (el.toastLayer.children.length > 2) {
    el.toastLayer.firstElementChild.remove();
  }
  requestAnimationFrame(() => toast.classList.add('is-show'));
  window.setTimeout(() => {
    toast.classList.remove('is-show');
    toast.classList.add('is-out');
    window.setTimeout(() => toast.remove(), 360);
  }, 1750);
}

function clearFeed() {
  el.feed.replaceChildren();
}

function addFeed(ev) {
  const item = document.createElement('div');
  item.className = 'feed-item';
  const plus = document.createElement('span');
  plus.className = 'plus';
  plus.textContent = `+${ev.points}`;
  item.appendChild(plus);
  const label = document.createElement('span');
  label.textContent = 'DRONE DOWN';
  item.appendChild(label);
  if (ev.combo > 1) {
    const combo = document.createElement('b');
    combo.textContent = `x${ev.combo}`;
    item.appendChild(combo);
  }
  el.feed.appendChild(item);
  while (el.feed.children.length > 4) el.feed.firstElementChild.remove();
  window.setTimeout(() => {
    item.classList.add('is-out');
    window.setTimeout(() => item.remove(), 340);
  }, 2500);

  el.scoreCard.classList.remove('is-hit');
  void el.scoreCard.offsetWidth;
  el.scoreCard.classList.add('is-hit');
}

let flashResetTimer = 0;
function triggerDamageFlash(ev) {
  const strength = Math.min(0.95, 0.42 + (ev.amount || 10) / 46);
  el.damageFlash.style.transition = 'none';
  el.damageFlash.style.opacity = String(strength);
  void el.damageFlash.offsetWidth;
  el.damageFlash.style.transition = 'opacity 0.55s ease-out';
  el.damageFlash.style.opacity = '0';
  window.clearTimeout(flashResetTimer);
  flashResetTimer = window.setTimeout(() => {
    el.damageFlash.style.transition = 'none';
    el.damageFlash.style.opacity = '0';
  }, 620);
}

function applyMode(mode) {
  el.app.classList.remove('is-menu', 'is-playing', 'is-paused', 'is-over');
  el.app.classList.add(`is-${mode}`);
  el.app.dataset.mode = mode;
  el.menu.setAttribute('aria-hidden', mode === 'menu' ? 'false' : 'true');
  el.hud.setAttribute('aria-hidden', mode === 'playing' || mode === 'paused' ? 'false' : 'true');
  el.pauseToggle.hidden = mode !== 'playing';
  if (mode !== 'playing') resetStick();
}

function hideTargets() {
  for (const t of targetEls.values()) t.root.classList.remove('is-visible');
  el.leadMarker.classList.remove('is-visible');
}

function startGame() {
  if (!game) return;
  game.audio.init();
  game.audio.ui();
  game.startRun();
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}

// ---------------------------------------------------------------------------
// Game events
// ---------------------------------------------------------------------------

function handleEvent(ev) {
  switch (ev.type) {
    case 'run-start': {
      applyMode('playing');
      el.pause.hidden = true;
      el.gameover.hidden = true;
      clearFeed();
      hideTargets();
      el.damageFlash.style.transition = 'none';
      el.damageFlash.style.opacity = '0';
      hudCache = {};
      break;
    }
    case 'pause': {
      applyMode('paused');
      updateLevelUI();
      el.pause.hidden = false;
      window.setTimeout(() => el.resumeBtn.focus({ preventScroll: true }), 40);
      break;
    }
    case 'resume': {
      applyMode('playing');
      el.pause.hidden = true;
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      break;
    }
    case 'menu': {
      applyMode('menu');
      el.pause.hidden = true;
      el.gameover.hidden = true;
      clearFeed();
      hideTargets();
      updateLevelUI();
      break;
    }
    case 'game-over': {
      applyMode('over');
      el.overScore.textContent = Math.floor(ev.score).toLocaleString('en-US');
      el.overKills.textContent = String(ev.kills);
      el.overDistance.textContent = `${ev.distance.toFixed(1)} KM`;
      el.overBest.textContent = Math.floor(ev.best).toLocaleString('en-US');
      el.newBest.hidden = !ev.newBest;
      el.overSub.textContent = ev.newBest
        ? 'A new personal best. The fjord will remember that pass.'
        : 'The swarm got through. The last light is still yours to chase.';
      el.gameover.hidden = false;
      window.setTimeout(() => el.againBtn.focus({ preventScroll: true }), 60);
      break;
    }
    case 'level': {
      updateLevelUI();
      break;
    }
    case 'kill': {
      addFeed(ev);
      break;
    }
    case 'wave': {
      showToast(`WAVE ${pad2(ev.wave)}`, 'TARGETS INBOUND · HOLD THE FJORD', 'amber');
      break;
    }
    case 'damage': {
      triggerDamageFlash(ev);
      break;
    }
    case 'crash': {
      showToast('TERRAIN IMPACT', '−36 HULL · RECOVERY BURN ENGAGED', 'coral');
      break;
    }
    case 'toast': {
      showToast(ev.title || '', ev.sub || '', ev.tone || 'cyan');
      break;
    }
    default:
      break;
  }
}

function drainEvents() {
  if (!game) return;
  const events = game.drainEvents();
  for (const ev of events) handleEvent(ev);
}

// ---------------------------------------------------------------------------
// HUD rendering
// ---------------------------------------------------------------------------

let hudCache = {};
function setHudText(node, value) {
  if (hudCache[node.id] === value) return;
  hudCache[node.id] = value;
  node.textContent = value;
}

const targetEls = new Map();
const _pv = new THREE.Vector3();

function getTargetEl(id) {
  let t = targetEls.get(id);
  if (t) return t;
  const root = document.createElement('div');
  root.className = 'target';
  root.innerHTML =
    '<svg class="target-bracket" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' +
    '<path d="M1 27 V1 H27 M73 1 H99 V27 M99 73 V99 H73 M27 99 H1 V73" />' +
    '</svg>' +
    '<div class="target-info"><span>HUNTER · <b class="t-dist">0M</b></span>' +
    '<div class="target-hp"><i></i></div></div>';
  t = {
    root,
    dist: root.querySelector('.t-dist'),
    hp: root.querySelector('.target-hp i'),
  };
  targetEls.set(id, t);
  el.targetLayer.appendChild(root);
  return t;
}

function updateTargets() {
  if (!game || (game.mode !== 'playing' && game.mode !== 'paused')) {
    hideTargets();
    return;
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  const cam = game.camera;
  const seen = new Set();
  const pxPerMeterBase = h / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov * 0.5)));

  for (const d of game.drones) {
    if (d.dead) continue;
    _pv.copy(d.pos).project(cam);
    if (_pv.z < -1 || _pv.z > 1) continue;
    const sx = (_pv.x * 0.5 + 0.5) * w;
    const sy = (-_pv.y * 0.5 + 0.5) * h;
    if (sx < -70 || sx > w + 70 || sy < -70 || sy > h + 70) continue;

    const dist = d.pos.distanceTo(game.jet.pos);
    const size = clamp((d.radius * 2.1 * pxPerMeterBase) / Math.max(dist, 1), 32, 170);
    const t = getTargetEl(d.id);
    t.root.classList.add('is-visible');
    t.root.style.left = `${sx.toFixed(1)}px`;
    t.root.style.top = `${sy.toFixed(1)}px`;
    t.root.style.width = `${size.toFixed(0)}px`;
    t.root.style.height = `${size.toFixed(0)}px`;
    t.dist.textContent = `${Math.round(dist)}M`;
    t.hp.style.width = `${clamp((d.hp / d.maxHp) * 100, 0, 100).toFixed(0)}%`;
    t.root.classList.toggle('is-locked', game.lockTarget === d);
    seen.add(d.id);
  }

  for (const [id, t] of targetEls) {
    if (!seen.has(id)) t.root.classList.remove('is-visible');
  }

  // Lead marker for the locked target.
  let leadVisible = false;
  if (game.lockTarget && !game.lockTarget.dead && game.aimPoint) {
    _pv.copy(game.aimPoint).project(cam);
    if (_pv.z > -1 && _pv.z < 1) {
      const lx = (_pv.x * 0.5 + 0.5) * w;
      const ly = (-_pv.y * 0.5 + 0.5) * h;
      if (lx > 8 && lx < w - 8 && ly > 8 && ly < h - 8) {
        el.leadMarker.style.left = `${lx.toFixed(1)}px`;
        el.leadMarker.style.top = `${ly.toFixed(1)}px`;
        el.leadMarker.classList.add('is-visible');
        leadVisible = true;
      }
    }
  }
  if (!leadVisible) el.leadMarker.classList.remove('is-visible');
}

function drawRadar() {
  const ctx = el.radarCtx;
  const W = 168;
  const H = 168;
  ctx.clearRect(0, 0, W, H);

  const baseY = H - 21;
  const usableH = H - 48;
  const range = 1550;
  const playerX = game.jet.pos.x;
  const playerZ = game.jet.pos.z;
  const mapX = (x) => W / 2 + clamp((x - playerX) / 630, -1.3, 1.3) * (W / 2 - 9);
  const mapY = (dz) => baseY - (dz / range) * usableH;

  // Grid.
  ctx.strokeStyle = 'rgba(237, 247, 243, 0.06)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i += 1) {
    ctx.beginPath();
    ctx.moveTo(8, 10 + ((H - 34) * i) / 4);
    ctx.lineTo(W - 8, 10 + ((H - 34) * i) / 4);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(W / 2, 8);
  ctx.lineTo(W / 2, H - 12);
  ctx.stroke();

  // Fjord corridor from behind the jet to the radar horizon.
  const leftPts = [];
  const rightPts = [];
  for (let dz = -130; dz <= range; dz += 55) {
    const z = playerZ - dz;
    const cx = valleyCenter(z);
    const w = valleyWidth(z) * 0.76;
    const dy = Math.min(baseY, mapY(dz));
    leftPts.push([mapX(cx - w), dy]);
    rightPts.push([mapX(cx + w), dy]);
  }
  ctx.beginPath();
  leftPts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  for (let i = rightPts.length - 1; i >= 0; i -= 1) ctx.lineTo(rightPts[i][0], rightPts[i][1]);
  ctx.closePath();
  ctx.fillStyle = 'rgba(132, 230, 220, 0.075)';
  ctx.fill();

  ctx.strokeStyle = 'rgba(132, 230, 220, 0.34)';
  ctx.lineWidth = 1.1;
  for (const pts of [leftPts, rightPts]) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.stroke();
  }

  // Range arcs.
  ctx.strokeStyle = 'rgba(132, 230, 220, 0.16)';
  ctx.lineWidth = 1;
  for (const frac of [0.42, 0.76]) {
    ctx.beginPath();
    ctx.ellipse(W / 2, baseY, 55 * frac + 8, usableH * frac * 0.42, 0, Math.PI, Math.PI * 2);
    ctx.stroke();
  }

  // Drones.
  for (const d of game.drones) {
    if (d.dead) continue;
    const dz = playerZ - d.pos.z;
    if (dz < -90 || dz > range) continue;
    const x = mapX(d.pos.x);
    const y = clamp(mapY(dz), 12, baseY + 2);
    const locked = game.lockTarget === d;
    ctx.save();
    ctx.translate(x, y);
    if (locked) {
      ctx.fillStyle = 'rgba(255, 178, 85, 0.22)';
      ctx.beginPath();
      ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = locked ? '#ffb255' : '#ff6b50';
    ctx.fillRect(-3.3, -3.3, 6.6, 6.6);
    ctx.restore();
    if (locked) {
      ctx.strokeStyle = 'rgba(255, 178, 85, 0.65)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, 8.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Player chevron at the bottom, pointing into the fjord.
  ctx.save();
  ctx.translate(W / 2, baseY);
  ctx.fillStyle = 'rgba(255, 178, 85, 0.2)';
  ctx.beginPath();
  ctx.arc(0, 1, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffb255';
  ctx.beginPath();
  ctx.moveTo(0, -8);
  ctx.lineTo(5.5, 6);
  ctx.lineTo(0, 3.2);
  ctx.lineTo(-5.5, 6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Sweep tick moving up the centre line.
  const sweep = ((game.time * 46) % (usableH + 24)) - 12;
  const sy = baseY - sweep;
  const grad = ctx.createLinearGradient(0, sy - 12, 0, sy + 2);
  grad.addColorStop(0, 'rgba(132, 230, 220, 0)');
  grad.addColorStop(1, 'rgba(132, 230, 220, 0.38)');
  ctx.strokeStyle = grad;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(12, sy);
  ctx.lineTo(W - 12, sy);
  ctx.stroke();
}

function updateHud() {
  if (!game) return;
  if (game.mode !== 'playing' && game.mode !== 'paused') return;

  setHudText(el.score, String(Math.max(0, Math.floor(game.score))).padStart(6, '0'));
  setHudText(el.combo, `x${game.combo}`);
  if (hudCache.comboHot !== (game.combo > 1)) {
    hudCache.comboHot = game.combo > 1;
    el.combo.classList.toggle('combo-hot', game.combo > 1);
  }
  setHudText(el.wave, `WAVE ${pad2(game.wave)}`);

  const hull = Math.max(0, Math.round(game.hull));
  setHudText(el.hullNum, String(hull));
  const hullPct = `${clamp(hull, 0, 100)}%`;
  if (hudCache.hullPct !== hullPct) {
    hudCache.hullPct = hullPct;
    el.hullFill.style.width = hullPct;
  }
  const low = hull <= 35;
  if (hudCache.low !== low) {
    hudCache.low = low;
    el.hullCard.classList.toggle('is-low', low);
  }
  setHudText(el.kills, pad2(game.kills));
  setHudText(el.distance, game.distance.toFixed(1));
  setHudText(el.speed, String(Math.round(game.jet.speed * 3.6)));
  setHudText(el.alt, String(Math.max(0, Math.round(game.jet.pos.y))).padStart(4, '0'));

  const boosting = game.boostAmount > 0.35;
  setHudText(el.throttle, boosting ? 'AB' : 'DRY');
  if (hudCache.boost !== boosting) {
    hudCache.boost = boosting;
    el.throttleCell.classList.toggle('is-boost', boosting);
  }

  const locked = !!game.lockTarget && !game.lockTarget.dead;
  const rocketNext = (game.shotCounter + 1) % 5 === 0;
  if (hudCache.locked !== locked) {
    hudCache.locked = locked;
    el.reticle.classList.toggle('is-locked', locked);
  }
  if (hudCache.rocketNext !== rocketNext) {
    hudCache.rocketNext = rocketNext;
    el.reticle.classList.toggle('is-rocket', rocketNext);
  }
  const reticleText = locked
    ? rocketNext
      ? 'TRACKING · ROCKET'
      : 'TRACKING · FIRE'
    : rocketNext
      ? 'ROCKET READY'
      : 'CANNON';
  setHudText(el.reticleLabel, reticleText);

  const warning = game.warning || '';
  if (hudCache.warning !== warning) {
    hudCache.warning = warning;
    el.warning.textContent = warning;
    el.warning.classList.toggle('is-visible', Boolean(warning));
  }

  updateTargets();
  drawRadar();
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const KEY_TO_CONTROL = {
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  KeyW: 'up',
  ArrowUp: 'up',
  KeyS: 'down',
  ArrowDown: 'down',
  ShiftLeft: 'boost',
  ShiftRight: 'boost',
  Space: 'fire',
};

function releaseControls() {
  if (!game) return;
  for (const key of Object.keys(game.controls)) game.controls[key] = false;
  document.querySelectorAll('.touch-btn.is-down').forEach((b) => b.classList.remove('is-down'));
  resetStick();
}

// Prefer the physical-key code, but fall back to key for tools and virtual keyboards that leave code empty.
function keyCode(e) {
  if (e.code) return e.code;
  const k = e.key;
  if (!k) return '';
  if (k === ' ') return 'Space';
  if (k.length === 1) {
    if (k >= '0' && k <= '9') return `Digit${k}`;
    const upper = k.toUpperCase();
    if (upper >= 'A' && upper <= 'Z') return `Key${upper}`;
    if (k === '-') return 'Minus';
    if (k === '=') return 'Equal';
    if (k === '[') return 'BracketLeft';
    if (k === ']') return 'BracketRight';
  }
  return k;
}

window.addEventListener('keydown', (e) => {
  if (!game) return;
  const code = keyCode(e);
  const ctrl = KEY_TO_CONTROL[code];
  if (ctrl) {
    if (e.repeat) {
      if (game.mode === 'playing') e.preventDefault();
      return;
    }
    if (game.mode === 'playing') {
      game.controls[ctrl] = true;
      e.preventDefault();
    }
    return;
  }

  if (e.repeat) return;

  if (code === 'KeyP' || code === 'Escape') {
    if (game.mode === 'playing') {
      e.preventDefault();
      game.pause();
    } else if (game.mode === 'paused') {
      e.preventDefault();
      game.resume();
    } else if (code === 'Escape' && game.mode === 'over') {
      game.returnToMenu();
    }
    return;
  }

  if (code === 'KeyM') {
    toggleMute();
    return;
  }

  if (code.startsWith('Digit') || code.startsWith('Numpad')) {
    const digit = Number(code.slice(-1));
    if (Number.isInteger(digit) && digit >= 0 && digit < LEVEL_COUNT) {
      e.preventDefault();
      setLevel(digit, { announce: true });
    }
    return;
  }

  if (code === 'BracketLeft' || code === 'Minus') {
    setLevel((game.level + LEVEL_COUNT - 1) % LEVEL_COUNT, { announce: true });
    return;
  }
  if (code === 'BracketRight' || code === 'Equal') {
    setLevel((game.level + 1) % LEVEL_COUNT, { announce: true });
    return;
  }

  if (code === 'Enter') {
    if (game.mode === 'menu' || game.mode === 'over') {
      e.preventDefault();
      startGame();
    } else if (game.mode === 'paused') {
      e.preventDefault();
      game.resume();
    }
  }
});

window.addEventListener('keyup', (e) => {
  if (!game) return;
  const ctrl = KEY_TO_CONTROL[keyCode(e)];
  if (ctrl) {
    game.controls[ctrl] = false;
    if (game.mode === 'playing') e.preventDefault();
  }
});

window.addEventListener('blur', releaseControls);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseControls();
});

// Touch hold buttons: fire and afterburner. Each finger keeps its own button.
document.querySelectorAll('.touch-btn').forEach((btn) => {
  const ctrl = btn.dataset.control;
  let activePointer = null;
  const press = (e) => {
    e.preventDefault();
    if (!game || game.mode !== 'playing') return;
    activePointer = e.pointerId;
    game.controls[ctrl] = true;
    btn.classList.add('is-down');
    try {
      btn.setPointerCapture(e.pointerId);
    } catch {
      /* not fatal */
    }
  };
  const release = (e) => {
    if (e && activePointer !== null && e.pointerId !== undefined && e.pointerId !== activePointer) return;
    activePointer = null;
    if (game) game.controls[ctrl] = false;
    btn.classList.remove('is-down');
  };
  btn.addEventListener('pointerdown', press);
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('lostpointercapture', release);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
});

// Left thumb stick: drag to bank, climb and dive.
let stickPointer = null;
let stickRadius = 1;

function positionStick(dx, dy) {
  if (!el.stickKnob) return;
  el.stickKnob.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`;
}

function setStickAxes(dx, dy) {
  if (!game) return;
  const dead = stickRadius * 0.24;
  game.controls.left = dx < -dead;
  game.controls.right = dx > dead;
  game.controls.up = dy < -dead;
  game.controls.down = dy > dead;
}

function resetStick() {
  stickPointer = null;
  if (el.touchStick) el.touchStick.classList.remove('is-active');
  positionStick(0, 0);
  if (game) {
    game.controls.left = false;
    game.controls.right = false;
    game.controls.up = false;
    game.controls.down = false;
  }
}

function readStick(e) {
  const rect = el.touchStick.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  stickRadius = rect.width * 0.31;
  let dx = e.clientX - cx;
  let dy = e.clientY - cy;
  const len = Math.hypot(dx, dy);
  if (len > stickRadius) {
    dx = (dx / len) * stickRadius;
    dy = (dy / len) * stickRadius;
  }
  positionStick(dx, dy);
  setStickAxes(dx, dy);
}

if (el.touchStick) {
  el.touchStick.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (!game || game.mode !== 'playing' || stickPointer !== null) return;
    stickPointer = e.pointerId;
    el.touchStick.classList.add('is-active');
    try {
      el.touchStick.setPointerCapture(e.pointerId);
    } catch {
      /* not fatal */
    }
    readStick(e);
  });
  el.touchStick.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickPointer) return;
    e.preventDefault();
    readStick(e);
  });
  const endStick = (e) => {
    if (e.pointerId !== stickPointer) return;
    resetStick();
  };
  el.touchStick.addEventListener('pointerup', endStick);
  el.touchStick.addEventListener('pointercancel', endStick);
  el.touchStick.addEventListener('lostpointercapture', endStick);
  el.touchStick.addEventListener('contextmenu', (e) => e.preventDefault());
}

function toggleMute() {
  if (!game) return;
  const muted = !game.audio.muted;
  game.audio.setMuted(muted);
  el.app.classList.toggle('is-muted', muted);
  el.soundToggle.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  el.soundToggle.title = muted ? 'Unmute (M)' : 'Mute (M)';
  if (!muted) game.audio.ui();
}

el.soundToggle.addEventListener('click', toggleMute);
el.pauseToggle.addEventListener('click', () => {
  if (!game) return;
  game.pause();
  el.pauseToggle.blur();
});
el.startBtn.addEventListener('click', startGame);
el.againBtn.addEventListener('click', startGame);
el.resumeBtn.addEventListener('click', () => game && game.resume());
el.restartPauseBtn.addEventListener('click', startGame);
el.quitBtn.addEventListener('click', () => game && game.returnToMenu());
el.toMenuBtn.addEventListener('click', () => game && game.returnToMenu());
el.prev.addEventListener('click', () => {
  if (!game) return;
  setLevel((game.level + LEVEL_COUNT - 1) % LEVEL_COUNT, { announce: true });
});
el.next.addEventListener('click', () => {
  if (!game) return;
  setLevel((game.level + 1) % LEVEL_COUNT, { announce: true });
});

// ---------------------------------------------------------------------------
// Boot, resize, main loop
// ---------------------------------------------------------------------------

let game = null;
let fpsSmooth = 60;
let lastFrame = performance.now();

try {
  game = new FjordStrike(el.canvas, { initialLevel });
} catch (err) {
  console.error('Fjord Strike failed to start:', err);
  game = null;
}

if (!game) {
  el.boot.classList.add('is-done');
  el.bootError.hidden = false;
} else {
  applyMode('menu');
  updateLevelUI();

  window.addEventListener('resize', () => {
    game.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio || 1.5, 1.5));
  });
  window.addEventListener('orientationchange', () => {
    window.setTimeout(() => {
      game.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio || 1.5, 1.5));
    }, 120);
  });

  window.__fjord = {
    game,
    setLevel: (n, announce = false) => setLevel(Number(n), { announce }),
    start: startGame,
    snapshot: () => game.snapshot(),
    fps: () => fpsSmooth,
    setControls: (patch) => Object.assign(game.controls, patch),
  };

  const bootDone = () => {
    el.boot.classList.add('is-done');
    window.setTimeout(() => {
      el.boot.hidden = true;
    }, 750);
  };
  requestAnimationFrame(() => requestAnimationFrame(bootDone));

  if (params.get('play') === '1') {
    window.setTimeout(startGame, 380);
  }

  lastFrame = performance.now();
  requestAnimationFrame(function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.max(0, (now - lastFrame) / 1000);
    lastFrame = now;
    if (dt > 0.0001) fpsSmooth = fpsSmooth * 0.93 + (1 / dt) * 0.07;

    game.frame(dt);
    drainEvents();
    updateHud();
  });
}
