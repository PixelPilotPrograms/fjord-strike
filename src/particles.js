import * as THREE from 'three';
import { SEED } from './config.js';
import { mulberry32 } from './noise.js';
import { NOISE_GLSL } from './shaderChunks.js';

const PARTICLE_VERT = /* glsl */ `
attribute vec3 aVel;
attribute vec3 aColA;
attribute vec3 aColB;
attribute vec4 aSize;   // sizeA, sizeB, alphaA, alphaB
attribute vec4 aDyn;    // birth, life, gravity, drag
attribute vec2 aMisc;   // softness, seed

uniform float uTime;
uniform float uPointScale;

varying vec3 vColor;
varying float vAlpha;
varying float vSoft;
varying float vSeed;

void main() {
  float age = uTime - aDyn.x;
  float t = age / max(aDyn.y, 0.0001);
  if (aDyn.y <= 0.0 || t < 0.0 || t > 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec3(0.0);
    vAlpha = 0.0;
    vSoft = 0.0;
    vSeed = 0.0;
    return;
  }

  vec3 p = position + aVel * age;
  float drag = aDyn.w;
  if (drag > 0.0) {
    float k = (1.0 - exp(-drag * age)) / drag;
    p = position + aVel * k;
  }
  p.y -= 0.5 * aDyn.z * age * age;

  vec4 mv = viewMatrix * vec4(p, 1.0);
  float size = mix(aSize.x, aSize.y, t);
  float px = size * uPointScale / max(-mv.z, 0.6);
  gl_PointSize = clamp(px, 1.0, 240.0);
  gl_Position = projectionMatrix * mv;

  vColor = mix(aColA, aColB, smoothstep(0.0, 1.0, t));
  float alpha = mix(aSize.z, aSize.w, pow(t, 0.85));
  alpha *= smoothstep(0.0, 0.055, t);
  // Smoke must never cover the jet or the camera: fade close particles.
  alpha *= smoothstep(2.2, 9.0, -mv.z);
  vAlpha = alpha;
  vSoft = aMisc.x;
  vSeed = aMisc.y;
}
`;

const PARTICLE_FRAG = /* glsl */ `
precision highp float;
varying vec3 vColor;
varying float vAlpha;
varying float vSoft;
varying float vSeed;

${NOISE_GLSL}

void main() {
  vec2 pc = gl_PointCoord - 0.5;
  float d = length(pc) * 2.0;
  if (d > 1.0 || vAlpha <= 0.002) discard;

  float radial = 1.0 - smoothstep(0.18, 1.0, d);
  float wisp = vnoise(gl_PointCoord * 4.2 + vec2(vSeed * 53.1, vSeed * 17.7));
  float shape = mix(1.0, clamp(0.35 + 0.95 * wisp, 0.0, 1.0), vSoft);
  float alpha = radial * shape * vAlpha;
  alpha = pow(alpha, 1.25);
  if (alpha < 0.003) discard;

  gl_FragColor = vec4(vColor, clamp(alpha, 0.0, 1.0));
}
`;

const tmpJitter = () => Math.random();

export class GPUParticles {
  constructor(scene, max = 9000) {
    this.max = max;
    this.cursor = 0;
    this.dirty = false;
    this.rand = mulberry32(SEED ^ 0x51f15e);
    this.time = 0;

    this.positions = new Float32Array(max * 3);
    this.velocities = new Float32Array(max * 3);
    this.colA = new Float32Array(max * 3);
    this.colB = new Float32Array(max * 3);
    this.size = new Float32Array(max * 4);
    this.dyn = new Float32Array(max * 4);
    this.misc = new Float32Array(max * 2);

    for (let i = 0; i < max; i += 1) {
      this.dyn[i * 4] = -1e7;
      this.dyn[i * 4 + 1] = 0.001;
    }

    const geo = new THREE.BufferGeometry();
    const setAttr = (name, arr, itemSize) => {
      const attr = new THREE.BufferAttribute(arr, itemSize);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, attr);
      return attr;
    };
    this.attrPos = setAttr('position', this.positions, 3);
    this.attrVel = setAttr('aVel', this.velocities, 3);
    this.attrColA = setAttr('aColA', this.colA, 3);
    this.attrColB = setAttr('aColB', this.colB, 3);
    this.attrSize = setAttr('aSize', this.size, 4);
    this.attrDyn = setAttr('aDyn', this.dyn, 4);
    this.attrMisc = setAttr('aMisc', this.misc, 2);

    this.material = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPointScale: { value: 600 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
    this.points.visible = false;
    scene.add(this.points);
  }

  setActive(active) {
    this.points.visible = active;
  }

  setPointScale(scale) {
    this.material.uniforms.uPointScale.value = scale;
  }

  setTime(time) {
    this.time = time;
    this.material.uniforms.uTime.value = time;
  }

  reset() {
    for (let i = 0; i < this.max; i += 1) {
      this.dyn[i * 4] = -1e7;
      this.dyn[i * 4 + 1] = 0.001;
    }
    this.attrDyn.needsUpdate = true;
    this.dirty = false;
  }

  flush() {
    if (!this.dirty) return;
    this.attrPos.needsUpdate = true;
    this.attrVel.needsUpdate = true;
    this.attrColA.needsUpdate = true;
    this.attrColB.needsUpdate = true;
    this.attrSize.needsUpdate = true;
    this.attrDyn.needsUpdate = true;
    this.attrMisc.needsUpdate = true;
    this.dirty = false;
  }

  // Low-level emit. Colors are linear HDR triples.
  emit({
    x, y, z, vx = 0, vy = 0, vz = 0,
    ca, cb, sa, sb, aa = 1, ab = 0,
    life = 1, gravity = 0, drag = 0, soft = 0,
  }) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const r = this.rand();

    this.positions[i * 3] = x;
    this.positions[i * 3 + 1] = y;
    this.positions[i * 3 + 2] = z;

    this.velocities[i * 3] = vx;
    this.velocities[i * 3 + 1] = vy;
    this.velocities[i * 3 + 2] = vz;

    this.colA[i * 3] = ca[0];
    this.colA[i * 3 + 1] = ca[1];
    this.colA[i * 3 + 2] = ca[2];
    this.colB[i * 3] = cb[0];
    this.colB[i * 3 + 1] = cb[1];
    this.colB[i * 3 + 2] = cb[2];

    this.size[i * 4] = sa;
    this.size[i * 4 + 1] = sb;
    this.size[i * 4 + 2] = aa;
    this.size[i * 4 + 3] = ab;

    this.dyn[i * 4] = this.time;
    this.dyn[i * 4 + 1] = life;
    this.dyn[i * 4 + 2] = gravity;
    this.dyn[i * 4 + 3] = drag;

    this.misc[i * 2] = soft;
    this.misc[i * 2 + 1] = r;
    this.dirty = true;
  }

  _r(a, b) {
    return a + this.rand() * (b - a);
  }

  // Two short flames per engine, blue inside and orange at the end.
  thruster(posA, posB, jetVelX, jetVelY, jetVelZ, forward, boost, level) {
    const t = this.time;
    const engines = [posA, posB];
    const count = boost > 0.5 ? 2 : 1;
    for (let e = 0; e < 2; e += 1) {
      const p = engines[e];
      for (let k = 0; k < count; k += 1) {
        const back = (boost > 0.5 ? 22 : 14) + this._r(-3, 3);
        this.emit({
          x: p.x + this._r(-0.16, 0.16),
          y: p.y + this._r(-0.14, 0.14),
          z: p.z + this._r(-0.15, 0.15),
          vx: jetVelX * 0.28 - forward.x * back + this._r(-2.2, 2.2),
          vy: jetVelY * 0.28 - forward.y * back + this._r(-2.2, 2.2) + 1.0,
          vz: jetVelZ * 0.28 - forward.z * back + this._r(-2.2, 2.2),
          ca: [0.28, 0.90, 2.30],
          cb: [1.75, 0.48, 0.07],
          sa: 0.34 + boost * 0.18,
          sb: 0.92 + boost * 0.55,
          aa: 0.95,
          ab: 0.0,
          life: 0.17 + this._r(0, 0.11) + boost * 0.06,
          gravity: 0,
          drag: 1.1,
          soft: 0.16,
        });
      }
    }
    void t;
    void level;
  }

  wingVapor(tipA, tipB, jetVelX, jetVelY, jetVelZ, strength) {
    const tips = [tipA, tipB];
    for (let i = 0; i < 2; i += 1) {
      const p = tips[i];
      if (this.rand() > 0.45 + strength * 0.5) continue;
      this.emit({
        x: p.x,
        y: p.y,
        z: p.z,
        vx: jetVelX * 0.22 + this._r(-2.5, 2.5),
        vy: jetVelY * 0.22 + this._r(-1.5, 1.8),
        vz: jetVelZ * 0.22 + this._r(-2.5, 2.5),
        ca: [0.85, 1.02, 1.30],
        cb: [0.78, 0.92, 1.18],
        sa: 0.28,
        sb: 1.6 + strength * 1.1,
        aa: 0.46 * strength,
        ab: 0.0,
        life: 0.28 + this._r(0, 0.22),
        gravity: 0,
        drag: 1.6,
        soft: 0.4,
      });
    }
  }

  muzzleFlash(pos, forward) {
    this.emit({
      x: pos.x, y: pos.y, z: pos.z,
      vx: forward.x * 12, vy: forward.y * 12, vz: forward.z * 12,
      ca: [7.5, 3.2, 1.0], cb: [1.5, 0.35, 0.08],
      sa: 1.4, sb: 0.4, aa: 0.9, ab: 0.0,
      life: 0.08, soft: 0.0,
    });
  }

  bulletTrail(x, y, z, vx, vy, vz, rocket = false) {
    if (rocket) {
      // Long-lived white smoke trail for every fifth shot.
      this.emit({
        x: x + this._r(-0.2, 0.2), y: y + this._r(-0.2, 0.2), z: z + this._r(-0.2, 0.2),
        vx: vx * 0.10 + this._r(-2.0, 2.0),
        vy: vy * 0.10 + this._r(0.2, 2.2),
        vz: vz * 0.10 + this._r(-2.0, 2.0),
        ca: [0.58, 0.61, 0.66], cb: [0.20, 0.23, 0.29],
        sa: 1.5, sb: 8.5, aa: 0.50, ab: 0.0,
        life: 5.8, gravity: -0.22, drag: 0.75, soft: 0.85,
      });
    } else {
      this.emit({
        x, y, z,
        vx: vx * 0.05 + this._r(-0.9, 0.9),
        vy: vy * 0.05 + this._r(-0.9, 0.9),
        vz: vz * 0.05 + this._r(-0.9, 0.9),
        ca: [7.5, 2.9, 0.85], cb: [1.7, 0.28, 0.04],
        sa: 0.62, sb: 0.22, aa: 1.0, ab: 0.0,
        life: 0.18, gravity: 0, drag: 0.5, soft: 0.05,
      });
    }
  }

  enemyTrail(x, y, z, vx, vy, vz) {
    this.emit({
      x, y, z,
      vx: vx * 0.04, vy: vy * 0.04, vz: vz * 0.04,
      ca: [7.0, 0.65, 0.25], cb: [1.6, 0.06, 0.02],
      sa: 0.75, sb: 0.22, aa: 0.95, ab: 0.0,
      life: 0.24, gravity: 0, drag: 0.3, soft: 0.05,
    });
  }

  hitSparks(pos, strength = 1) {
    for (let i = 0; i < 14; i += 1) {
      const theta = this.rand() * Math.PI * 2;
      const phi = Math.acos(this.rand() * 2 - 1);
      const sp = this._r(14, 42) * strength;
      this.emit({
        x: pos.x, y: pos.y, z: pos.z,
        vx: Math.sin(phi) * Math.cos(theta) * sp,
        vy: Math.cos(phi) * sp + 3,
        vz: Math.sin(phi) * Math.sin(theta) * sp,
        ca: [9.5, 4.8, 1.4], cb: [2.2, 0.24, 0.02],
        sa: 0.65, sb: 0.2, aa: 1.0, ab: 0.0,
        life: this._r(0.35, 0.85), gravity: 9.5, drag: 0.35, soft: 0.0,
      });
    }
    this.emit({
      x: pos.x, y: pos.y, z: pos.z,
      vx: 0, vy: 3, vz: 0,
      ca: [7.0, 3.2, 1.0], cb: [1.8, 0.35, 0.06],
      sa: 3.2 * strength, sb: 6.0 * strength, aa: 0.9, ab: 0.0,
      life: 0.22, gravity: -1.0, drag: 1.0, soft: 0.3,
    });
  }

  explosion(pos, scale = 1) {
    const x = pos.x;
    const y = pos.y;
    const z = pos.z;

    // Short white-hot flash.
    for (let i = 0; i < 2; i += 1) {
      this.emit({
        x: x + this._r(-1, 1), y: y + this._r(-1, 1), z: z + this._r(-1, 1),
        vx: 0, vy: 2, vz: 0,
        ca: [12.0, 8.0, 4.0], cb: [3.2, 1.2, 0.28],
        sa: 15 * scale, sb: 44 * scale, aa: 1.0, ab: 0.0,
        life: 0.13 + i * 0.04, gravity: 0, drag: 0, soft: 0.0,
      });
    }

    // 30 fire puffs that cool from white to orange to black.
    for (let i = 0; i < 30; i += 1) {
      const theta = this.rand() * Math.PI * 2;
      const cosPhi = this.rand() * 1.7 - 0.55;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      const sp = this._r(8, 36) * scale;
      this.emit({
        x: x + this._r(-1.3, 1.3) * scale,
        y: y + this._r(-1.0, 1.3) * scale,
        z: z + this._r(-1.3, 1.3) * scale,
        vx: sinPhi * Math.cos(theta) * sp,
        vy: cosPhi * sp * 0.8 + 4.0,
        vz: sinPhi * Math.sin(theta) * sp,
        ca: [8.2, 3.4, 0.82], cb: [0.55, 0.09, 0.01],
        sa: 4.6 * scale, sb: 14.5 * scale,
        aa: 0.94, ab: 0.0,
        life: this._r(0.55, 1.18), gravity: -2.4, drag: 1.2, soft: 0.3,
      });
    }

    // Dark smoke that hangs for seconds.
    for (let i = 0; i < 26; i += 1) {
      const theta = this.rand() * Math.PI * 2;
      const sp = this._r(4, 17) * scale;
      this.emit({
        x: x + this._r(-1.8, 1.8) * scale,
        y: y + this._r(-1.2, 1.8) * scale,
        z: z + this._r(-1.8, 1.8) * scale,
        vx: Math.cos(theta) * sp,
        vy: this._r(1.5, 8.5),
        vz: Math.sin(theta) * sp,
        ca: [0.31, 0.27, 0.24], cb: [0.075, 0.088, 0.115],
        sa: 6.5 * scale, sb: 27 * scale,
        aa: 0.56, ab: 0.0,
        life: this._r(2.8, 5.2), gravity: -1.4, drag: 0.55, soft: 0.88,
      });
    }

    // 120 falling sparks.
    for (let i = 0; i < 120; i += 1) {
      const theta = this.rand() * Math.PI * 2;
      const cosPhi = this.rand() * 2 - 0.35;
      const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
      const sp = this._r(18, 64) * scale;
      this.emit({
        x: x + this._r(-1.0, 1.0), y: y + this._r(-1.0, 1.0), z: z + this._r(-1.0, 1.0),
        vx: sinPhi * Math.cos(theta) * sp,
        vy: cosPhi * sp + 7.0,
        vz: sinPhi * Math.sin(theta) * sp,
        ca: [10.0, 5.0, 1.5], cb: [2.0, 0.24, 0.02],
        sa: 0.95 * Math.sqrt(scale), sb: 0.25,
        aa: 1.0, ab: 0.0,
        life: this._r(0.65, 1.85), gravity: 9.6, drag: 0.3, soft: 0.0,
      });
    }
  }

  // Player takes a hit: quick sparks and dark puffs at the camera side of the jet.
  damageBurst(pos) {
    for (let i = 0; i < 16; i += 1) {
      const theta = this.rand() * Math.PI * 2;
      const sp = this._r(12, 34);
      this.emit({
        x: pos.x + this._r(-1.5, 1.5),
        y: pos.y + this._r(-1.0, 1.5),
        z: pos.z + this._r(1.0, 4.0),
        vx: Math.cos(theta) * sp,
        vy: Math.sin(theta) * sp + 3,
        vz: this._r(-10, 24),
        ca: [9.0, 3.6, 1.0], cb: [1.4, 0.18, 0.02],
        sa: 0.7, sb: 0.2, aa: 1.0, ab: 0.0,
        life: this._r(0.3, 0.8), gravity: 8.0, drag: 0.4, soft: 0.0,
      });
    }
    for (let i = 0; i < 5; i += 1) {
      this.emit({
        x: pos.x + this._r(-2, 2), y: pos.y + this._r(-1, 2), z: pos.z + this._r(2, 6),
        vx: this._r(-7, 7), vy: this._r(-2, 7), vz: this._r(4, 14),
        ca: [0.45, 0.26, 0.16], cb: [0.07, 0.075, 0.09],
        sa: 1.5, sb: 7.5, aa: 0.55, ab: 0.0,
        life: this._r(0.8, 1.8), gravity: -0.8, drag: 0.6, soft: 0.85,
      });
    }
  }
}

export { tmpJitter };
