import * as THREE from 'three';
import {
  SEED,
  FIXED_DT,
  LEVEL_COUNT,
  SUN_DIR,
} from './config.js';
import {
  mulberry32,
  clamp,
  lerp,
  smoothstep,
  wrapAngle,
  valleyCenter,
  valleyWidth,
  terrainHeight,
} from './noise.js';
import { FjordWorld } from './world.js';
import { JetVisual, createDroneVisual, createLegacyBolt } from './aircraft.js';
import { GPUParticles } from './particles.js';
import { PostPipeline } from './post.js';
import { GameAudio } from './audio.js';

const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);
const BASE_SPEED = 76;
const BOOST_SPEED = 118;
const BASE_FOV = 58;
const EXPOSURE = 0.98;
const BEST_KEY = 'fjord-strike-best-v1';
const CRUISE_ALT = 78;

function moveToward(current, target, maxDelta) {
  if (Math.abs(target - current) <= maxDelta) return target;
  return current + Math.sign(target - current) * maxDelta;
}

function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

// Squared distance from point c to segment [a, b].
function distSqPointSegment(a, b, c) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (len2 > 1e-9) {
    t = ((c.x - a.x) * abx + (c.y - a.y) * aby + (c.z - a.z) * abz) / len2;
    t = clamp(t, 0, 1);
  }
  const dx = a.x + abx * t - c.x;
  const dy = a.y + aby * t - c.y;
  const dz = a.z + abz * t - c.z;
  return dx * dx + dy * dy + dz * dz;
}

function loadBest() {
  try {
    return Number(window.localStorage.getItem(BEST_KEY)) || 0;
  } catch {
    return 0;
  }
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, String(value));
  } catch {
    /* storage is optional */
  }
}

export class FjordStrike {
  constructor(canvas, { initialLevel = 9 } = {}) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x020508, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.autoClear = true;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 16 / 9, 0.5, 14000);
    this.camera.position.set(0, 82, 8);

    this.world = new FjordWorld(this.scene, this.renderer);
    this.post = new PostPipeline(this.renderer);
    this.particles = new GPUParticles(this.scene, 9000);
    this.audio = new GameAudio();

    this.jetVisual = new JetVisual();
    this.jetRoot = this.jetVisual.root;
    this.scene.add(this.jetRoot);

    this.legacyRoot = new THREE.Group();
    this.legacyRoot.name = 'legacy-projectiles';
    this.scene.add(this.legacyRoot);
    this.legacyEffects = [];

    this.level = 9;
    this.pendingLevel = clamp(Math.round(initialLevel), 0, LEVEL_COUNT - 1);
    this.time = 0;
    this.acc = 0;
    this.frameCounter = 0;
    this.mode = 'menu';
    this.eventQueue = [];
    this.best = loadBest();

    this.controls = {
      left: false,
      right: false,
      up: false,
      down: false,
      boost: false,
      fire: false,
    };

    this.rng = mulberry32(SEED ^ 0x9e3779b9);

    this.jet = {
      pos: new THREE.Vector3(valleyCenter(-40), 82, -40),
      yaw: 0,
      pitch: 0,
      bank: 0,
      speed: 80,
      quat: new THREE.Quaternion(),
      forward: new THREE.Vector3(0, 0, -1),
      up: new THREE.Vector3(0, 1, 0),
    };
    this.drones = [];
    this.playerShots = [];
    this.enemyShots = [];
    this.lockTarget = null;
    this.aimPoint = null;
    this.warning = null;
    this.nextDroneId = 1;

    this.score = 0;
    this.kills = 0;
    this.wave = 1;
    this.combo = 1;
    this.comboTimer = 0;
    this.hull = 100;
    this.distance = 0;
    this.invuln = 0;
    this.spawnTimer = 0;
    this.fireCooldown = 0;
    this.shotCounter = 0;
    this.exhaustAccum = 0;
    this.vaporAccum = 0;
    this.shake = 0;
    this.turnInput = 0;
    this.boostAmount = 0;
    this.motionAmount = 0;
    this.attractClock = 0;

    // Render resolution adapts down on slow machines, then recovers when there is headroom.
    this.viewW = window.innerWidth;
    this.viewH = window.innerHeight;
    this.baseDpr = 1;
    this.quality = 1.0;
    this.perfAccum = 0;
    this.perfFrames = 0;

    this.cam = {
      quat: new THREE.Quaternion(),
      pos: new THREE.Vector3(),
      fov: BASE_FOV,
      snap: true,
    };
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._targetQuat = new THREE.Quaternion();
    this._v1 = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._v3 = new THREE.Vector3();
    this._v4 = new THREE.Vector3();
    this._muzzle = new THREE.Vector3();
    this._engineA = new THREE.Vector3();
    this._engineB = new THREE.Vector3();
    this._tipA = new THREE.Vector3();
    this._tipB = new THREE.Vector3();
    this._lookTarget = new THREE.Vector3();

    // Place the attract-mode jet on the fjord centre line.
    this._placeJetAtRunStart(84);
    this.setLevel(this.pendingLevel, true);
    this.resize(window.innerWidth, window.innerHeight, Math.min(window.devicePixelRatio || 1, 1.5));
    this.updateCamera(1 / 60, true);
    this.render(1 / 60);
  }

  resize(width, height, pixelRatio) {
    this.viewW = Math.max(1, Math.floor(width));
    this.viewH = Math.max(1, Math.floor(height));
    this.baseDpr = Math.min(pixelRatio || 1, 1.5);
    this._applyRenderSize();
  }

  _applyRenderSize() {
    const w = this.viewW;
    const h = this.viewH;
    const pr = Math.max(0.55, this.baseDpr * this.quality);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.post.setSize(w, h, pr);
  }

  setQuality(scale) {
    this.quality = clamp(scale, 0.55, 1.0);
    this._applyRenderSize();
  }

  on(event, data = {}) {
    this.eventQueue.push({ type: event, ...data });
  }

  drainEvents() {
    const out = this.eventQueue;
    this.eventQueue = [];
    return out;
  }

  // -------------------------------------------------------------------------
  // Level switching
  // -------------------------------------------------------------------------

  setLevel(level, initial = false) {
    const next = clamp(Math.round(level), 0, LEVEL_COUNT - 1);
    this.level = next;
    this.world.setLevel(next, initial);
    this.jetVisual.setLevel(next, this.time);
    this.particles.setActive(next >= 7);
    this.legacyRoot.visible = next < 7;
    this._clearProjectiles();
    if (next >= 7) {
      this._clearLegacyEffects();
    }
    this.world.sunLight.castShadow = next >= 3 && this.mode !== 'menu';
    // Levels 8+ use the weighted chase camera; snap it when entering from the rigid rig.
    if (next >= 8) this.cam.snap = true;
    if (!initial) this.on('level', { level: next });
  }

  // -------------------------------------------------------------------------
  // Run state
  // -------------------------------------------------------------------------

  _resetControls() {
    for (const k of Object.keys(this.controls)) this.controls[k] = false;
  }

  _placeJetAtRunStart(speed = BASE_SPEED) {
    const z = -40;
    const x = valleyCenter(z);
    this.jet.pos.set(x, CRUISE_ALT, z);
    const dx = valleyCenter(z - 300) - x;
    this.jet.yaw = Math.atan2(-dx, 300);
    this.jet.pitch = 0;
    this.jet.bank = 0;
    this.jet.speed = speed;
    this._euler.set(0, this.jet.yaw, 0, 'YXZ');
    this.jet.quat.setFromEuler(this._euler);
    this._updateJetTransform();
    this.cam.snap = true;
    this.jetRoot.visible = true;
  }

  startRun() {
    this.audio.init();
    this._clearDrones();
    this._clearProjectiles();
    this._clearLegacyEffects();
    this.particles.reset();
    this.rng = mulberry32(SEED ^ 0x9e3779b9);

    this.mode = 'playing';
    this.acc = 0;
    this._resetControls();
    this._placeJetAtRunStart(BASE_SPEED);

    this.score = 0;
    this.kills = 0;
    this.wave = 1;
    this.combo = 1;
    this.comboTimer = 0;
    this.hull = 100;
    this.distance = 0;
    this.invuln = 1.2;
    this.spawnTimer = 1.0;
    this.fireCooldown = 0.35;
    this.shotCounter = 0;
    this.exhaustAccum = 0;
    this.vaporAccum = 0;
    this.shake = 0;
    this.lockTarget = null;
    this.aimPoint = null;
    this.warning = null;
    this.attractClock = 0;
    this.world.sunLight.castShadow = this.level >= 3;
    this.on('run-start');
  }

  returnToMenu() {
    this._clearDrones();
    this._clearProjectiles();
    this._clearLegacyEffects();
    this.particles.reset();
    this._resetControls();
    this.mode = 'menu';
    this.acc = 0;
    this.hull = 100;
    this.warning = null;
    this.lockTarget = null;
    this.aimPoint = null;
    this.jetRoot.visible = true;
    this.world.sunLight.castShadow = false;
    this.attractClock = 0;
    this._placeJetAtRunStart(82);
    this.audio.setEngine(0.3, 0, 0);
    this.on('menu');
  }

  pause() {
    if (this.mode !== 'playing') return;
    this.mode = 'paused';
    this._resetControls();
    this.audio.setEngine(0, 0, 0);
    this.on('pause');
  }

  resume() {
    if (this.mode !== 'paused') return;
    this.mode = 'playing';
    this.acc = 0;
    this.on('resume');
  }

  togglePause() {
    if (this.mode === 'playing') this.pause();
    else if (this.mode === 'paused') this.resume();
  }

  endRun() {
    if (this.mode === 'over') return;
    this.mode = 'over';
    this._resetControls();
    this.warning = null;
    this.lockTarget = null;
    this.audio.setEngine(0, 0, 0);
    this.audio.explosion(1.35);

    if (this.level >= 7) {
      this.particles.explosion(this.jet.pos, 1.5);
    } else {
      this._spawnLegacyExplosion(this.jet.pos, 2.0);
    }
    this.jetRoot.visible = false;

    const newBest = this.score > this.best;
    if (newBest) {
      this.best = this.score;
      saveBest(this.best);
    }
    this.on('game-over', {
      score: this.score,
      kills: this.kills,
      wave: this.wave,
      distance: this.distance,
      best: this.best,
      newBest,
    });
  }

  // -------------------------------------------------------------------------
  // Main frame
  // -------------------------------------------------------------------------

  frame(dtRaw) {
    const dt = Math.min(0.1, Math.max(0, dtRaw));

    // Auto-scale internal resolution if frames run long for over a second.
    if ((this.mode === 'playing' || this.mode === 'menu') && dtRaw > 0 && dtRaw < 0.5) {
      this.perfAccum += dtRaw;
      this.perfFrames += 1;
      if (this.perfAccum >= 1.2 && this.perfFrames >= 4) {
        const avg = this.perfAccum / this.perfFrames;
        this.perfAccum = 0;
        this.perfFrames = 0;
        if (avg > 0.030 && this.quality > 0.56) {
          this.setQuality(this.quality - 0.15);
        } else if (avg < 0.0175 && this.quality < 0.99 && this.mode === 'menu') {
          this.setQuality(this.quality + 0.1);
        }
      }
    }

    if (this.mode === 'playing' || this.mode === 'menu') {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= FIXED_DT && steps < 5) {
        this.step(FIXED_DT);
        this.acc -= FIXED_DT;
        steps += 1;
      }
      if (steps === 5) this.acc = 0;
    } else if (this.mode === 'over') {
      // Let the last explosion and the clouds keep moving behind the report.
      this.time += dt;
      this._updateLegacyEffects(dt);
    }

    this.render(dt);
  }

  step(dt) {
    this.time += dt;
    this.frameCounter += 1;

    if (this.mode === 'menu') {
      this._updateAttractFlight(dt);
      this._updateJetTransform(dt);
      this._emitEngineEffects(dt);
      this.updateCamera(dt);
      return;
    }

    this._updatePlayerFlight(dt);
    this._updateJetTransform(dt);
    this._emitEngineEffects(dt);

    this.invuln = Math.max(0, this.invuln - dt);
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.shake = Math.max(0, this.shake - dt * 2.8);

    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.combo = 1;
      }
    }

    this._updateSpawning(dt);
    this._updateDrones(dt);
    this._updatePlayerShots(dt);
    this._updateEnemyShots(dt);
    this._updateLegacyEffects(dt);
    this._updateLock();
    this._updateWarning();

    if (this.drones.some((d) => d.dead)) {
      this.drones = this.drones.filter((d) => !d.dead);
    }

    if (this.controls.fire && this.fireCooldown <= 0 && this.mode === 'playing') {
      this._fireWeapon();
    }

    if (this.hull <= 0 && this.mode === 'playing') {
      this.endRun();
    }

    this.updateCamera(dt);
    this.particles.flush();
  }

  // -------------------------------------------------------------------------
  // Flight
  // -------------------------------------------------------------------------

  _updateAttractFlight(dt) {
    this.attractClock += dt;
    const jet = this.jet;
    const t = this.attractClock;

    const ahead = 300;
    const zAhead = jet.pos.z - ahead;
    const desiredYaw = Math.atan2(-(valleyCenter(zAhead) - jet.pos.x), ahead);
    const yawErr = wrapAngle(desiredYaw - jet.yaw);
    const bankTarget = clamp(yawErr * 1.9 + Math.sin(t * 0.33) * 0.10, -0.48, 0.48);
    jet.bank = damp(jet.bank, bankTarget, 2.5, dt);
    jet.yaw += (jet.bank * 0.72 + yawErr * 0.22) * dt;

    const cruise = 82 + Math.sin(t * 0.27) * 7;
    const altErr = cruise - jet.pos.y;
    jet.pitch = damp(jet.pitch, clamp(altErr * 0.007, -0.14, 0.14), 2.2, dt);
    jet.speed = damp(jet.speed, 82 + Math.sin(t * 0.22) * 5, 1.2, dt);

    this.turnInput = bankTarget / 0.48;
    this.boostAmount = 0;
    this.motionAmount = clamp(0.28 + Math.abs(jet.bank) * 0.45, 0, 1);

    this._euler.set(jet.pitch, jet.yaw, jet.bank, 'YXZ');
    jet.quat.setFromEuler(this._euler);
    jet.forward.copy(FORWARD).applyQuaternion(jet.quat);
    jet.up.copy(UP).applyQuaternion(jet.quat);
    jet.pos.addScaledVector(jet.forward, jet.speed * dt);
  }

  _updatePlayerFlight(dt) {
    const jet = this.jet;
    const c = this.controls;
    const bankInput = (c.left ? 1 : 0) - (c.right ? 1 : 0);
    const pitchInput = (c.up ? 1 : 0) - (c.down ? 1 : 0);

    const targetBank = bankInput * 0.84;
    const bankSpeed = bankInput !== 0 ? 3.4 : 2.35;
    jet.bank = moveToward(jet.bank, targetBank, bankSpeed * dt);

    // Gentle pitch hold / auto-cruise when the pilot lets go of W and S.
    let autoPitch = 0;
    if (pitchInput === 0) {
      autoPitch += clamp((CRUISE_ALT - jet.pos.y) * 0.0065, -0.16, 0.20);
      if (jet.pos.y > 250) autoPitch -= 0.12;
    }
    const targetPitch = clamp(pitchInput * 0.36 + autoPitch, -0.44, 0.46);
    const pitchSpeed = pitchInput !== 0 ? 2.5 : 1.35;
    jet.pitch = moveToward(jet.pitch, targetPitch, pitchSpeed * dt);

    // Banking turns the jet; direct input adds a little yaw authority.
    jet.yaw += (jet.bank * 0.80 + bankInput * 0.22) * Math.cos(jet.pitch) * dt;

    // Corridor assist keeps straight flight inside the meandering fjord.
    const ahead = 310;
    const zAhead = jet.pos.z - ahead;
    const desiredYaw = Math.atan2(-(valleyCenter(zAhead) - jet.pos.x), ahead);
    const yawErr = wrapAngle(desiredYaw - jet.yaw);
    const assistScale = bankInput === 0 ? 1.0 : 0.25;
    jet.yaw += clamp(yawErr * 1.05, -0.34, 0.34) * assistScale * Math.cos(jet.pitch) * dt;

    // Extra safety pitch only when not commanding a dive.
    if (this._aheadTerrain() > jet.pos.y - 26 && jet.pitch < 0.16) {
      jet.pitch = moveToward(jet.pitch, 0.20, 1.6 * dt);
    }

    const boosting = c.boost ? 1 : 0;
    this.boostAmount = damp(this.boostAmount, boosting, boosting ? 3.2 : 2.2, dt);
    jet.speed = damp(jet.speed, boosting ? BOOST_SPEED : BASE_SPEED, boosting ? 2.1 : 1.25, dt);
    this.turnInput = bankInput;

    this._euler.set(jet.pitch, jet.yaw, jet.bank, 'YXZ');
    jet.quat.setFromEuler(this._euler);
    jet.forward.copy(FORWARD).applyQuaternion(jet.quat);
    jet.up.copy(UP).applyQuaternion(jet.quat);
    jet.pos.addScaledVector(jet.forward, jet.speed * dt);

    this.distance += (jet.speed * dt) / 1000;
    const speedFrac = clamp((jet.speed - BASE_SPEED) / (BOOST_SPEED - BASE_SPEED), 0, 1);
    this.motionAmount = clamp(0.26 + speedFrac * 0.50 + Math.abs(jet.bank) * 0.28, 0, 1);

    // Water and terrain.
    const ground = terrainHeight(jet.pos.x, jet.pos.z);
    if (ground > 1.5 && jet.pos.y < ground + 4.2) {
      this._handleTerrainHit();
    } else if (jet.pos.y < 7.2) {
      jet.pos.y = 7.2;
      if (jet.pitch < 0.03) jet.pitch = 0.045;
      if (this.invuln <= 0) {
        this._applyDamage(7, 'WATER');
        this.invuln = 0.9;
        this.shake = 0.8;
      }
    }
  }

  _aheadTerrain() {
    const jet = this.jet;
    const dist = 230;
    let highest = -100;
    for (let i = 1; i <= 3; i += 1) {
      const d = (dist * i) / 3;
      const x = jet.pos.x + jet.forward.x * d;
      const z = jet.pos.z + jet.forward.z * d;
      highest = Math.max(highest, terrainHeight(x, z));
    }
    return highest;
  }

  _handleTerrainHit() {
    if (this.invuln > 0.2) {
      // Still nudge the jet out of the wall while protected.
      const z = this.jet.pos.z - 40;
      this.jet.pos.x = valleyCenter(z);
      this.jet.pos.y = Math.max(this.jet.pos.y, 70);
      this.jet.bank = 0;
      this.jet.pitch = 0.05;
      return;
    }
    this.audio.explosion(0.9);
    this._applyDamage(36, 'TERRAIN', true);
    if (this.hull <= 0) return;
    this.invuln = 2.0;
    this.shake = 1.4;
    const z = this.jet.pos.z - 70;
    this.jet.pos.x = valleyCenter(z);
    this.jet.pos.y = 84;
    this.jet.pos.z = z;
    const desiredYaw = Math.atan2(-(valleyCenter(z - 300) - this.jet.pos.x), 300);
    this.jet.yaw = desiredYaw;
    this.jet.pitch = 0.02;
    this.jet.bank = 0;
    this.jet.speed = Math.min(this.jet.speed, 88);
    this.cam.snap = true;
    this.on('crash', { source: 'terrain' });
  }

  _applyDamage(amount, source, skipBurst = false) {
    if (this.mode !== 'playing') return;
    this.hull = Math.max(0, this.hull - amount);
    this.shake = Math.max(this.shake, 0.9);
    if (!skipBurst && this.level >= 7) {
      this._v1.copy(this.jet.pos).addScaledVector(this.jet.up, 1.6);
      this._v1.z += 2.0;
      this.particles.damageBurst(this._v1);
    }
    this.audio.damage();
    this.on('damage', { amount, source, hull: this.hull });
    if (this.hull <= 0) {
      this.endRun();
    }
  }

  _updateJetTransform() {
    const jet = this.jet;
    this.jetRoot.position.copy(jet.pos);
    this.jetRoot.quaternion.copy(jet.quat);
    this.jetRoot.updateMatrixWorld(true);
  }

  _emitEngineEffects(dt) {
    const jet = this.jet;
    if (this.level >= 7) {
      this.jetVisual.getEnginePositions(this._engineA, this._engineB);
      const interval = this.boostAmount > 0.4 ? 0.015 : 0.026;
      this.exhaustAccum = Math.min(this.exhaustAccum + dt, 0.12);
      while (this.exhaustAccum >= interval) {
        this.exhaustAccum -= interval;
        this.particles.thruster(
          this._engineA,
          this._engineB,
          jet.forward.x * jet.speed,
          jet.forward.y * jet.speed,
          jet.forward.z * jet.speed,
          jet.forward,
          this.boostAmount,
          this.level,
        );
      }
    }

    if (this.level >= 8) {
      const turnStrength = smoothstep(0.22, 0.62, Math.abs(jet.bank) / 0.84) * (0.55 + this.boostAmount * 0.45);
      if (turnStrength > 0.12) {
        this.jetVisual.getWingtipPositions(this._tipA, this._tipB);
        this.vaporAccum = Math.min(this.vaporAccum + dt, 0.06);
        while (this.vaporAccum >= 0.013) {
          this.vaporAccum -= 0.013;
          this.particles.wingVapor(
            this._tipA,
            this._tipB,
            jet.forward.x * jet.speed,
            jet.forward.y * jet.speed,
            jet.forward.z * jet.speed,
            turnStrength,
          );
        }
      } else {
        this.vaporAccum = 0;
      }
    }
    void dt;
  }

  // -------------------------------------------------------------------------
  // Camera
  // -------------------------------------------------------------------------

  _baseFov() {
    const aspect = this.camera.aspect || 16 / 9;
    if (aspect >= 1.3) return BASE_FOV;
    const halfH = THREE.MathUtils.degToRad(38);
    const fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfH) / Math.max(aspect, 0.45)));
    return clamp(fov, BASE_FOV, 90);
  }

  updateCamera(dt, force = false) {
    const jet = this.jet;
    const cam = this.cam;
    const level = this.level;
    const flexible = level >= 8;
    const baseFov = this._baseFov();
    const boostFov = flexible ? this.boostAmount * 7.0 + clamp((jet.speed - BASE_SPEED) / (BOOST_SPEED - BASE_SPEED), 0, 1) * 1.2 : 0;

    if (!flexible) {
      // Rigid chase camera for levels 0-7.
      this._v1.set(0, 4.2, 21.5).applyQuaternion(jet.quat);
      this.camera.position.copy(jet.pos).add(this._v1);
      this.camera.up.copy(jet.up);
      this._lookTarget.copy(jet.pos).addScaledVector(jet.forward, 38).addScaledVector(jet.up, 2.4);
      this.camera.lookAt(this._lookTarget);
      cam.fov = baseFov + boostFov;
    } else {
      // LEVEL 8+: follow with weight, lean half as much, widen with speed.
      if (cam.snap || force) {
        this._euler.set(jet.pitch * 0.9, jet.yaw, jet.bank * 0.5, 'YXZ');
        cam.quat.setFromEuler(this._euler);
        this._v1.set(0, 3.8, 16.0).applyQuaternion(cam.quat);
        cam.pos.copy(jet.pos).add(this._v1);
        cam.snap = false;
      } else {
        this._euler.set(jet.pitch * 0.88, jet.yaw, jet.bank * 0.5, 'YXZ');
        this._targetQuat.setFromEuler(this._euler);
        const qRate = 1 - Math.exp(-3.9 * dt);
        cam.quat.slerp(this._targetQuat, qRate);

        this._v2.set(0, 3.8, 16.0).applyQuaternion(cam.quat);
        this._v2.add(jet.pos);
        const pRate = 1 - Math.exp(-7.5 * dt);
        cam.pos.lerp(this._v2, pRate);
      }

      this.camera.position.copy(cam.pos);
      // Slight constant shake plus damage shake.
      const baseShake = (0.018 + this.boostAmount * 0.055 + Math.abs(jet.bank) * 0.03) * (this.mode === 'playing' ? 1 : 0.45);
      const amp = baseShake + this.shake * 0.16;
      this.camera.position.x += Math.sin(this.time * 47.3) * amp;
      this.camera.position.y += Math.sin(this.time * 39.1 + 1.3) * amp;
      this.camera.position.z += Math.sin(this.time * 31.7 + 0.4) * amp * 0.5;

      this.camera.up.set(0, 1, 0).applyQuaternion(cam.quat);
      this._lookTarget.copy(jet.pos).addScaledVector(jet.forward, 38).addScaledVector(jet.up, 2.0);
      this.camera.lookAt(this._lookTarget);
      cam.fov = baseFov + boostFov;
    }

    if (Math.abs(this.camera.fov - cam.fov) > 0.001) {
      this.camera.fov = cam.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  // -------------------------------------------------------------------------
  // Drones
  // -------------------------------------------------------------------------

  _updateSpawning(dt) {
    this.spawnTimer -= dt;
    const alive = this.drones.reduce((n, d) => n + (d.dead ? 0 : 1), 0);
    const maxDrones = Math.min(7, 3 + Math.floor((this.wave - 1) / 2));
    if (this.spawnTimer <= 0 && alive < maxDrones) {
      this._spawnDrone();
      if (this.wave >= 2 && alive + 1 < maxDrones && this.rng() < 0.36) {
        this._spawnDrone();
      }
      const baseInterval = Math.max(0.95, 2.15 - (this.wave - 1) * 0.10);
      this.spawnTimer = baseInterval * (0.76 + this.rng() * 0.5);
    }
  }

  _spawnDrone() {
    const jet = this.jet;
    const z = jet.pos.z - (820 + this.rng() * 520 + this.drones.length * 70);
    const laneFrac = (this.rng() * 2 - 1) * 0.58;
    const anchorY = 56 + this.rng() * 94 + Math.min(34, (this.wave - 1) * 4);
    const w = valleyWidth(z);
    const x = valleyCenter(z) + laneFrac * w * 0.58;
    const hp = 2 + Math.floor((this.wave - 1) / 3);

    const group = createDroneVisual();
    group.position.set(x, anchorY, z);
    this.scene.add(group);

    const drone = {
      id: this.nextDroneId++,
      group,
      pos: group.position,
      vel: new THREE.Vector3(0, 0, 12),
      anchorZ: z,
      laneFrac,
      anchorY,
      phase: this.rng() * Math.PI * 2,
      weaveX: 26 + this.rng() * 42,
      weaveY: 8 + this.rng() * 15,
      speedZ: 12 + this.rng() * 12 + Math.min(10, this.wave * 0.8),
      hp,
      maxHp: hp,
      radius: 6.6,
      fireTimer: 1.1 + this.rng() * 2.0,
      age: 0,
      hitFlash: 0,
      dead: false,
    };
    this.drones.push(drone);
  }

  _updateDrones(dt) {
    const jet = this.jet;
    const jetSpeed = jet.speed;
    for (const d of this.drones) {
      if (d.dead) continue;
      d.age += dt;
      d.anchorZ += d.speedZ * dt;
      const w = valleyWidth(d.anchorZ);
      const cx = valleyCenter(d.anchorZ);
      const ramp = smoothstep(0, 2.4, d.age);
      const wx = Math.sin(d.age * 0.82 + d.phase) * d.weaveX * ramp;
      const x = clamp(cx + d.laneFrac * w * 0.58 + wx, cx - w * 0.78, cx + w * 0.78);
      const y = d.anchorY + Math.sin(d.age * 1.24 + d.phase * 1.7) * d.weaveY * ramp;
      d.pos.set(x, y, d.anchorZ);

      d.vel.set(
        Math.cos(d.age * 0.82 + d.phase) * 0.82 * d.weaveX * ramp,
        Math.cos(d.age * 1.24 + d.phase * 1.7) * 1.24 * d.weaveY * ramp,
        d.speedZ,
      );

      // Face the way it flies (+Z forward); add a little bank in turns.
      this._v1.copy(d.pos).add(d.vel);
      d.group.lookAt(this._v1);
      d.group.rotateZ(-Math.cos(d.age * 0.82 + d.phase) * 0.28 * ramp);

      // Spin the four rotors, alternating direction.
      const rotors = d.group.userData.rotors;
      for (let i = 0; i < rotors.length; i += 1) {
        rotors[i].rotation.y += dt * (i % 2 === 0 ? 44 : -44);
      }

      if (d.hitFlash > 0) {
        d.hitFlash = Math.max(0, d.hitFlash - dt * 5.5);
        const g = d.group.userData.glowMat;
        const b = d.group.userData.baseGlow;
        const k = 1 + d.hitFlash * 4.5;
        g.color.setRGB(b.r * k, b.g * k + d.hitFlash * 2.0, b.b * k + d.hitFlash * 1.4);
      }

      // Leave the fight if the player has passed it.
      if (d.anchorZ > jet.pos.z + 150) {
        d.dead = true;
        d.group.removeFromParent();
        this._disposeObject(d.group);
        continue;
      }

      // Fire red bolts at the player once in range.
      d.fireTimer -= dt;
      const relZ = d.pos.z - jet.pos.z;
      if (d.fireTimer <= 0 && relZ < -130 && relZ > -1500) {
        const dist = d.pos.distanceTo(jet.pos);
        if (dist < 1200) {
          this._fireEnemyShot(d, dist, jetSpeed);
          d.fireTimer = Math.max(1.05, 2.85 - this.wave * 0.11) + this.rng() * 1.35;
        } else {
          d.fireTimer = 0.6;
        }
      }

      // Body collision with the player.
      if (this.invuln <= 0) {
        const dx = d.pos.x - jet.pos.x;
        const dy = d.pos.y - jet.pos.y;
        const dz = d.pos.z - jet.pos.z;
        if (dx * dx + dy * dy + dz * dz < 9.2 * 9.2) {
          this._killDrone(d, d.pos, false);
          if (this.level >= 7) {
            this.particles.explosion(d.pos, 0.9);
          } else {
            this._spawnLegacyExplosion(d.pos, 0.9);
          }
          this.audio.explosion(0.9);
          this._applyDamage(20, 'COLLISION');
          this.invuln = 0.8;
        }
      }
    }
  }

  _fireEnemyShot(drone) {
    const jet = this.jet;
    const dist = drone.pos.distanceTo(jet.pos);
    const speed = 172;
    const lead = Math.min(0.42, dist / 900) * (dist / speed);
    this._v1
      .copy(jet.pos)
      .addScaledVector(jet.forward, jet.speed * lead)
      .sub(drone.pos)
      .normalize();
    const spread = 0.012 + Math.min(0.012, this.wave * 0.0015);
    this._v1.x += (this.rng() - 0.5) * spread * 2;
    this._v1.y += (this.rng() - 0.5) * spread * 2;
    this._v1.z += (this.rng() - 0.5) * spread * 2;
    this._v1.normalize();

    // Muzzle a little ahead of the eye.
    this._v2.copy(drone.pos).addScaledVector(this._v1, 4.0);
    const shot = {
      pos: this._v2.clone(),
      vel: this._v1.clone().multiplyScalar(speed),
      life: 6.5,
      mesh: null,
    };
    if (this.level < 7) {
      shot.mesh = createLegacyBolt(0xff5b32, false);
      shot.mesh.scale.setScalar(1.9);
      shot.mesh.position.copy(shot.pos);
      this.legacyRoot.add(shot.mesh);
    }
    this.enemyShots.push(shot);
    this.on('enemy-fire', { x: drone.pos.x, y: drone.pos.y, z: drone.pos.z });
  }

  // -------------------------------------------------------------------------
  // Player weapons
  // -------------------------------------------------------------------------

  _updateLock() {
    const jet = this.jet;
    let best = null;
    let bestDot = Math.cos(0.235);
    for (const d of this.drones) {
      if (d.dead) continue;
      this._v1.copy(d.pos).sub(jet.pos);
      const dist = this._v1.length();
      if (dist > 1500 || dist < 15) continue;
      this._v1.multiplyScalar(1 / dist);
      const dot = this._v1.dot(jet.forward);
      if (dot > bestDot) {
        bestDot = dot;
        best = d;
      }
    }
    this.lockTarget = best;
    if (best) {
      const dist = best.pos.distanceTo(jet.pos);
      const t = dist / 320;
      this.aimPoint = (this.aimPoint || new THREE.Vector3()).copy(best.pos).addScaledVector(best.vel, t);
    } else {
      this.aimPoint = null;
    }
  }

  _fireWeapon() {
    if (this.mode !== 'playing' || this.fireCooldown > 0) return;
    this.fireCooldown = 0.135;
    this.shotCounter += 1;
    const rocket = this.shotCounter % 5 === 0;
    const jet = this.jet;

    // Start just under the nose so the tracers do not clip the canopy.
    this._muzzle.copy(jet.pos).addScaledVector(jet.forward, 2.6).addScaledVector(jet.up, -0.45);
    const dir = this._v1.copy(jet.forward);
    const speed = rocket ? 188 : 320;

    const target = this.lockTarget;
    if (target && !target.dead) {
      const dist = target.pos.distanceTo(this._muzzle);
      const t = dist / speed;
      this._v2.copy(target.pos).addScaledVector(target.vel, t).sub(this._muzzle).normalize();
      if (this._v2.dot(jet.forward) > 0.93) {
        dir.copy(this._v2);
      }
    }
    dir.normalize();

    const shot = {
      pos: this._muzzle.clone(),
      prevPos: this._muzzle.clone(),
      vel: dir.clone().multiplyScalar(speed),
      life: rocket ? 4.2 : 2.2,
      rocket,
      trailTick: 0,
      mesh: null,
    };
    if (this.level < 7) {
      shot.mesh = createLegacyBolt(rocket ? 0xffd27a : 0xffb055, rocket);
      shot.mesh.position.copy(shot.pos);
      this.legacyRoot.add(shot.mesh);
    } else {
      this.particles.muzzleFlash(this._muzzle, dir);
    }
    this.playerShots.push(shot);
    this.audio.shoot(rocket);
    this.on('fire', { rocket });
    if (rocket) this.on('toast', { title: 'ROCKET AWAY', tone: 'amber' });
  }

  _updatePlayerShots(dt) {
    for (let i = this.playerShots.length - 1; i >= 0; i -= 1) {
      const s = this.playerShots[i];
      s.life -= dt;
      s.prevPos.copy(s.pos);
      s.pos.addScaledVector(s.vel, dt);
      s.trailTick += 1;

      if (this.level >= 7) {
        if (s.rocket) {
          this.particles.bulletTrail(s.pos.x, s.pos.y, s.pos.z, s.vel.x, s.vel.y, s.vel.z, true);
          this._v1.copy(s.pos).addScaledVector(s.vel, -0.04);
          this.particles.muzzleFlash(this._v1, this._v2.copy(s.vel).normalize());
        } else {
          this.particles.bulletTrail(s.pos.x, s.pos.y, s.pos.z, s.vel.x, s.vel.y, s.vel.z, false);
        }
      } else if (s.mesh) {
        s.mesh.position.copy(s.pos);
        this._v1.copy(s.pos).add(s.vel);
        s.mesh.lookAt(this._v1);
      }

      let hitSomething = false;
      for (const d of this.drones) {
        if (d.dead) continue;
        const reach = d.radius + (s.rocket ? 5.5 : 1.4);
        if (distSqPointSegment(s.prevPos, s.pos, d.pos) <= reach * reach) {
          hitSomething = true;
          if (s.rocket) {
            this._explodeRocket(s.pos, d);
          } else {
            this._damageDrone(d, 1, s.pos);
          }
          break;
        }
      }

      const outOfRange =
        s.life <= 0 ||
        s.pos.z < this.jet.pos.z - 1900 ||
        s.pos.z > this.jet.pos.z + 250 ||
        s.pos.y < 0.5 ||
        s.pos.y > 1200;
      if (hitSomething || outOfRange) {
        this._removeShotAt(i);
      }
    }
  }

  _removeShotAt(index) {
    const s = this.playerShots[index];
    if (s.mesh) {
      this.legacyRoot.remove(s.mesh);
      s.mesh.geometry.dispose();
      s.mesh.material.dispose();
    }
    this.playerShots.splice(index, 1);
  }

  _explodeRocket(pos, directDrone) {
    const center = pos.clone();
    if (this.level >= 7) {
      this.particles.explosion(center, 1.0);
    } else {
      this._spawnLegacyExplosion(center, 1.1);
    }
    this.audio.explosion(0.95);
    this.shake = Math.max(this.shake, 0.35);
    if (directDrone && !directDrone.dead) {
      this._damageDrone(directDrone, 3, directDrone.pos, true);
    }
    for (const d of this.drones) {
      if (d.dead) continue;
      const dsq = d.pos.distanceToSquared(center);
      if (dsq < 52 * 52) {
        this._damageDrone(d, 2, d.pos, true);
      }
    }
    // Push the camera a little on close blasts.
    const dist = center.distanceTo(this.jet.pos);
    if (dist < 150) this.shake = Math.max(this.shake, 0.8);
  }

  _damageDrone(d, amount, hitPos, quiet = false) {
    if (d.dead) return;
    d.hp -= amount;
    d.hitFlash = 1;
    if (!quiet) this.audio.hit();
    if (this.level >= 7) {
      this._v1.copy(hitPos).lerp(d.pos, 0.5);
      this.particles.hitSparks(this._v1, d.hp <= 0 ? 1.25 : 0.75);
    }
    if (d.hp <= 0) {
      this._killDrone(d, d.pos, true);
    }
  }

  _killDrone(d, pos, scored = true) {
    if (d.dead) return;
    d.dead = true;
    d.group.removeFromParent();
    this._disposeObject(d.group);

    if (this.level >= 7) {
      this.particles.explosion(pos, 1.0);
    } else {
      this._spawnLegacyExplosion(pos, 1.0);
    }
    this.audio.explosion(1.0);

    if (scored) {
      if (this.comboTimer > 0) {
        this.combo = Math.min(5, this.combo + 1);
      } else {
        this.combo = 1;
      }
      this.comboTimer = 4.2;
      const points = 100 * this.combo + Math.min(60, (this.wave - 1) * 10);
      this.score += points;
      this.kills += 1;

      const newWave = 1 + Math.floor(this.kills / 5);
      const waveChanged = newWave !== this.wave;
      this.wave = newWave;
      if (waveChanged) this.on('wave', { wave: this.wave });
      this.on('kill', { points, combo: this.combo, kills: this.kills, wave: this.wave });
    }
  }

  _disposeObject(obj) {
    obj.traverse((child) => {
      if (child.isMesh) {
        if (child.geometry) child.geometry.dispose();
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          mats.forEach((m) => {
            if (m && m.map) m.map.dispose();
            if (m && m.dispose) m.dispose();
          });
        }
      }
    });
  }

  _clearDrones() {
    for (const d of this.drones) {
      d.group.removeFromParent();
      this._disposeObject(d.group);
    }
    this.drones = [];
  }

  _clearProjectiles() {
    for (const s of this.playerShots) {
      if (s.mesh) {
        this.legacyRoot.remove(s.mesh);
        s.mesh.geometry.dispose();
        s.mesh.material.dispose();
      }
    }
    for (const e of this.enemyShots) {
      if (e.mesh) {
        this.legacyRoot.remove(e.mesh);
        e.mesh.geometry.dispose();
        e.mesh.material.dispose();
      }
    }
    this.playerShots = [];
    this.enemyShots = [];
    // Remove any leftover children of the legacy projectile root.
    for (let i = this.legacyRoot.children.length - 1; i >= 0; i -= 1) {
      const c = this.legacyRoot.children[i];
      this.legacyRoot.remove(c);
      if (c.geometry) c.geometry.dispose();
      if (c.material) c.material.dispose();
    }
  }

  _clearLegacyEffects() {
    for (const fx of this.legacyEffects) {
      fx.mesh.removeFromParent();
      fx.mesh.geometry.dispose();
      fx.mesh.material.dispose();
    }
    this.legacyEffects = [];
  }

  _spawnLegacyExplosion(pos, scale = 1) {
    if (this.level >= 7) return;
    const geo = new THREE.SphereGeometry(1, 12, 8);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(6.5, 2.6, 0.7),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(3.5 * scale);
    this.legacyRoot.add(mesh);
    this.legacyEffects.push({ mesh, age: 0, life: 0.55, scale });
  }

  _updateLegacyEffects(dt) {
    for (let i = this.legacyEffects.length - 1; i >= 0; i -= 1) {
      const fx = this.legacyEffects[i];
      fx.age += dt;
      const t = clamp(fx.age / fx.life, 0, 1);
      fx.mesh.scale.setScalar((4 + t * 24) * fx.scale);
      fx.mesh.material.opacity = (1 - t) * (1 - t) * 0.92;
      fx.mesh.material.color.setRGB(6.5 * (1 - t * 0.5), 2.6 * (1 - t * 0.75), 0.7 * (1 - t));
      if (t >= 1) {
        fx.mesh.removeFromParent();
        fx.mesh.geometry.dispose();
        fx.mesh.material.dispose();
        this.legacyEffects.splice(i, 1);
      }
    }
  }

  _updateEnemyShots(dt) {
    const jet = this.jet;
    const hitRadiusSq = 8.6 * 8.6;
    for (let i = this.enemyShots.length - 1; i >= 0; i -= 1) {
      const s = this.enemyShots[i];
      s.life -= dt;
      s.pos.addScaledVector(s.vel, dt);

      if (this.level >= 7) {
        this.particles.enemyTrail(s.pos.x, s.pos.y, s.pos.z, s.vel.x, s.vel.y, s.vel.z);
      } else if (s.mesh) {
        s.mesh.position.copy(s.pos);
      }

      const dx = s.pos.x - jet.pos.x;
      const dy = s.pos.y - jet.pos.y;
      const dz = s.pos.z - jet.pos.z;
      let remove = false;
      if (dx * dx + dy * dy + dz * dz < hitRadiusSq) {
        remove = true;
        if (this.invuln <= 0) {
          const dmg = 8 + Math.min(5, this.wave - 1);
          this._applyDamage(dmg, 'DRONE');
          this.invuln = 0.32;
        }
      } else if (
        s.life <= 0 ||
        s.pos.z > jet.pos.z + 260 ||
        s.pos.z < jet.pos.z - 2400 ||
        s.pos.y < 0.2 ||
        s.pos.y > 1350
      ) {
        remove = true;
      }

      if (remove) {
        if (s.mesh) {
          this.legacyRoot.remove(s.mesh);
          s.mesh.geometry.dispose();
          s.mesh.material.dispose();
        }
        this.enemyShots.splice(i, 1);
      }
    }
  }

  _updateWarning() {
    if (this.mode !== 'playing') {
      this.warning = null;
      return;
    }
    if (this.hull <= 30) {
      this.warning = 'HULL CRITICAL';
      return;
    }
    const ahead = this._aheadTerrain();
    const waterClearance = this.jet.pos.y - Math.max(0, terrainHeight(this.jet.pos.x, this.jet.pos.z));
    if (ahead > this.jet.pos.y - 34 || (waterClearance < 26 && this.jet.pos.y < 60)) {
      this.warning = 'PULL UP';
    } else {
      this.warning = null;
    }
  }

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  render(dt = 1 / 60) {
    const jet = this.jet;
    this.jetVisual.update(this.time, this.boostAmount, this.turnInput);
    this.world.update(this.time, this.camera, jet.pos);

    const pointScale =
      this.post.renderH / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)));
    this.particles.setPointScale(pointScale);
    this.particles.setTime(this.time);
    this.particles.flush();

    const frozen = this.mode === 'paused';
    const motion = this.mode === 'over' ? 0 : this.motionAmount;
    this.post.render(this.scene, this.camera, {
      level: this.level,
      time: this.time,
      exposure: EXPOSURE,
      motionAmount: motion,
      frame: this.frameCounter,
      frozen,
      sunDir: this.world.sunDir,
    });

    // Audio engine follows speed and boost.
    const speedFrac = clamp((jet.speed - BASE_SPEED) / (BOOST_SPEED - BASE_SPEED), 0, 1);
    if (this.mode === 'playing') {
      this.audio.setEngine(speedFrac, this.boostAmount, 1);
    } else if (this.mode === 'menu') {
      this.audio.setEngine(0.2, 0, this.audio.started ? 0.35 : 0);
    }
    void dt;
  }

  // Debug / test hooks.
  snapshot() {
    return {
      mode: this.mode,
      level: this.level,
      score: this.score,
      hull: Math.round(this.hull),
      kills: this.kills,
      wave: this.wave,
      combo: this.combo,
      drones: this.drones.filter((d) => !d.dead).length,
      playerShots: this.playerShots.length,
      enemyShots: this.enemyShots.length,
      x: +this.jet.pos.x.toFixed(1),
      y: +this.jet.pos.y.toFixed(1),
      z: +this.jet.pos.z.toFixed(1),
      speed: +this.jet.speed.toFixed(1),
      bank: +this.jet.bank.toFixed(2),
      pitch: +this.jet.pitch.toFixed(2),
      distance: +this.distance.toFixed(2),
      best: this.best,
      warning: this.warning,
    };
  }
}
