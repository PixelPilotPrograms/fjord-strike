import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

function makeFlatShapeGeometry(points, thickness, bevel, smooth = 2) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: smooth,
    curveSegments: 2,
  });
  // Shape XY -> world XZ. Extrusion thickness now points down; center it.
  geo.rotateX(Math.PI / 2);
  geo.translate(0, thickness / 2, 0);
  return geo;
}

function makeVerticalShapeGeometry(points, thickness, bevel) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 2,
  });
  // Shape XY -> world ZY, extrusion centered on X.
  geo.rotateY(-Math.PI / 2);
  geo.translate(thickness / 2, 0, 0);
  return geo;
}

function shadowify(group, cast = true, receive = true) {
  group.traverse((obj) => {
    if (!obj.isMesh) return;
    const m = obj.material;
    const opaque = m && !m.transparent && (m.isMeshStandardMaterial || m.isMeshPhysicalMaterial);
    obj.castShadow = cast && opaque;
    obj.receiveShadow = receive && opaque;
  });
}

function makeNumberTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 384);

  // Stencil-like "07" with a worn cream fill and amber bar.
  ctx.font = '800 250px "Arial Narrow", "Barlow Condensed", Impact, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(6, 12, 16, 0.55)';
  ctx.fillText('07', 262, 203);
  ctx.fillStyle = '#f1eadb';
  ctx.fillText('07', 256, 196);

  ctx.fillStyle = '#ffa23f';
  ctx.fillRect(118, 300, 150, 14);
  ctx.fillStyle = 'rgba(10,16,20,0.65)';
  for (let i = 0; i < 9; i += 1) {
    ctx.fillRect(120 + i * 17, 300, 6, 14);
  }
  // Small stencil break lines.
  ctx.fillStyle = 'rgba(30, 42, 48, 0.35)';
  ctx.fillRect(250, 90, 8, 70);
  ctx.fillRect(250, 200, 8, 70);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// LEVEL 0: crude prototype jet
// ---------------------------------------------------------------------------

function buildSimpleJet() {
  const group = new THREE.Group();
  group.name = 'simple-jet';

  const bodyMat = new THREE.MeshLambertMaterial({ color: 0xb7c3c8, flatShading: true });
  const wingMat = new THREE.MeshLambertMaterial({ color: 0x7d929c, flatShading: true });
  const trimMat = new THREE.MeshLambertMaterial({ color: 0xffa23f, flatShading: true });
  const darkMat = new THREE.MeshLambertMaterial({ color: 0x23323a, flatShading: true });
  const glassMat = new THREE.MeshLambertMaterial({ color: 0x1d4b5c, flatShading: true });

  const body = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.7, 13.2), bodyMat);
  body.position.z = -0.5;
  group.add(body);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(1.2, 5.0, 4), bodyMat);
  nose.rotation.x = -Math.PI / 2;
  nose.rotation.y = Math.PI / 4;
  nose.position.z = -9.6;
  group.add(nose);

  // A small pitot spike.
  const spike = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 2.2), darkMat);
  spike.position.set(0, 0, -10.4);
  group.add(spike);

  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.28, 3.3), wingMat);
    wing.position.set(side * 3.3, 0.02, 1.55);
    wing.rotation.y = -side * 0.34;
    group.add(wing);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.31, 0.55), trimMat);
    stripe.position.set(side * 5.6, 0.02, 2.42);
    stripe.rotation.y = -side * 0.34;
    group.add(stripe);

    const tailplane = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.24, 1.6), wingMat);
    tailplane.position.set(side * 1.75, 0.35, 7.3);
    tailplane.rotation.y = -side * 0.26;
    group.add(tailplane);

    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.4, 1.7), wingMat);
    fin.position.set(side * 1.1, 1.5, 7.5);
    fin.rotation.z = -side * 0.24;
    group.add(fin);

    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.5, 1.75), trimMat);
    tip.position.set(side * 1.39, 2.69, 7.5);
    tip.rotation.z = -side * 0.24;
    group.add(tip);
  }

  const canopy = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), glassMat);
  canopy.scale.set(0.82, 0.62, 2.15);
  canopy.position.set(0, 0.88, -4.0);
  group.add(canopy);

  const intakeL = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.65, 2.5), darkMat);
  intakeL.position.set(-1.22, -0.35, -2.2);
  group.add(intakeL);
  const intakeR = intakeL.clone();
  intakeR.position.x = 1.22;
  group.add(intakeR);

  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.7, 1.6, 10), darkMat);
  nozzle.rotation.x = Math.PI / 2;
  nozzle.position.set(0, 0, 7.35);
  group.add(nozzle);

  // Simple flame cone, shown at LEVEL 0 only.
  const flameOuter = new THREE.Mesh(
    new THREE.ConeGeometry(0.5, 3.0, 8, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xff7b2e,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  flameOuter.rotation.x = Math.PI / 2;
  flameOuter.position.set(0, 0, 9.0);
  group.add(flameOuter);

  const flameInner = new THREE.Mesh(
    new THREE.ConeGeometry(0.24, 1.9, 6, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x73d9ff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  flameInner.rotation.x = Math.PI / 2;
  flameInner.position.set(0, 0, 8.5);
  group.add(flameInner);

  return { group, flames: [flameOuter, flameInner], simpleFlameBaseZ: [9.0, 8.5] };
}

// ---------------------------------------------------------------------------
// LEVEL 1+: detailed twin-engine fighter
// ---------------------------------------------------------------------------

function buildDetailedJet() {
  const detail = new THREE.Group();
  detail.name = 'detailed-jet';

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0x506673,
    metalness: 0.48,
    roughness: 0.44,
    side: THREE.DoubleSide,
  });
  const wingMat = new THREE.MeshStandardMaterial({
    color: 0x5e7684,
    metalness: 0.44,
    roughness: 0.47,
    side: THREE.DoubleSide,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x30424d,
    metalness: 0.56,
    roughness: 0.42,
    side: THREE.DoubleSide,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x95a5ae,
    metalness: 0.74,
    roughness: 0.3,
  });
  const nozzleMat = new THREE.MeshStandardMaterial({
    color: 0x14191d,
    metalness: 0.88,
    roughness: 0.34,
    side: THREE.DoubleSide,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0xff9f3d,
    metalness: 0.22,
    roughness: 0.48,
  });
  const sootMat = new THREE.MeshStandardMaterial({
    color: 0x07090a,
    metalness: 0.0,
    roughness: 1.0,
    side: THREE.DoubleSide,
  });
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: 0x0d3443,
    metalness: 0.55,
    roughness: 0.055,
    transparent: true,
    opacity: 0.86,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x10161a, roughness: 0.85 });
  const linesMat = new THREE.MeshBasicMaterial({
    color: 0x0c1317,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const rivetMat = new THREE.MeshBasicMaterial({ color: 0x182227 });

  // --- Fuselage: lofted lathe profile, 19 m long ---
  const profile = [
    [0.001, -9.75],
    [0.17, -9.45],
    [0.40, -8.75],
    [0.64, -7.45],
    [0.86, -5.75],
    [1.06, -3.55],
    [1.22, -1.0],
    [1.29, 1.7],
    [1.24, 4.0],
    [1.12, 6.2],
    [0.96, 7.95],
    [0.80, 9.3],
  ];
  const hullGeo = new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    26,
  );
  hullGeo.rotateX(Math.PI / 2);
  hullGeo.scale(0.94, 0.78, 1.0);
  const hull = new THREE.Mesh(hullGeo, hullMat);
  detail.add(hull);

  // Radome and pitot.
  const radome = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.5, 14), darkMat);
  radome.rotation.x = -Math.PI / 2;
  radome.position.set(0, 0, -10.12);
  detail.add(radome);

  const pitot = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.035, 1.6, 8), metalMat);
  pitot.rotation.x = Math.PI / 2;
  pitot.position.set(0, 0, -11.4);
  detail.add(pitot);

  // Dorsal spine and wing-root fairing.
  const spine = new THREE.Mesh(new RoundedBoxGeometry(0.82, 0.46, 9.0, 2, 0.2), hullMat);
  spine.position.set(0, 0.9, 1.5);
  detail.add(spine);

  const hump = new THREE.Mesh(new RoundedBoxGeometry(1.0, 0.58, 2.6, 2, 0.24), hullMat);
  hump.position.set(0, 0.82, -2.75);
  detail.add(hump);

  const rootFairing = new THREE.Mesh(new RoundedBoxGeometry(1.15, 0.46, 5.9, 2, 0.22), hullMat);
  rootFairing.position.set(0, 0.18, 0.15);
  detail.add(rootFairing);

  // --- Swept wings (thin) ---
  const rightWingPts = [
    [0.55, -2.95],
    [6.85, 0.82],
    [6.85, 1.88],
    [0.86, 3.25],
  ];
  const leftWingPts = [
    [-0.55, -2.95],
    [-0.86, 3.25],
    [-6.85, 1.88],
    [-6.85, 0.82],
  ];
  const wingGeoR = makeFlatShapeGeometry(rightWingPts, 0.16, 0.055, 2);
  const wingGeoL = makeFlatShapeGeometry(leftWingPts, 0.16, 0.055, 2);
  const wingR = new THREE.Mesh(wingGeoR, wingMat);
  wingR.position.y = 0.14;
  detail.add(wingR);
  const wingL = new THREE.Mesh(wingGeoL, wingMat);
  wingL.position.y = 0.14;
  detail.add(wingL);

  // Leading-edge root extensions from the cockpit into the wings.
  const lerxPtsR = [
    [0.60, -5.45],
    [2.15, -2.65],
    [2.5, -1.85],
    [0.56, -2.5],
  ];
  const lerxPtsL = [
    [-0.60, -5.45],
    [-0.56, -2.5],
    [-2.5, -1.85],
    [-2.15, -2.65],
  ];
  const lerxR = new THREE.Mesh(makeFlatShapeGeometry(lerxPtsR, 0.12, 0.04, 2), wingMat);
  lerxR.position.y = 0.19;
  detail.add(lerxR);
  const lerxL = new THREE.Mesh(makeFlatShapeGeometry(lerxPtsL, 0.12, 0.04, 2), wingMat);
  lerxL.position.y = 0.19;
  detail.add(lerxL);

  // Amber wingtip bands.
  for (const side of [-1, 1]) {
    const band = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.17, 1.2, 2, 0.05), accentMat);
    band.position.set(side * 6.38, 0.225, 1.4);
    detail.add(band);

    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 3.1, 10), metalMat);
    rail.rotation.x = Math.PI / 2;
    rail.position.set(side * 7.18, 0.2, 0.45);
    detail.add(rail);

    const railTip = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.55, 10), accentMat);
    railTip.rotation.x = -Math.PI / 2;
    railTip.position.set(side * 7.18, 0.2, -1.37);
    detail.add(railTip);

    // Underwing pylon and a single long-range missile per side.
    const pylon = new THREE.Mesh(new RoundedBoxGeometry(0.16, 0.42, 1.9, 2, 0.05), darkMat);
    pylon.position.set(side * 3.55, -0.26, 0.9);
    detail.add(pylon);

    const missile = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 2.85, 10), metalMat);
    missile.rotation.x = Math.PI / 2;
    missile.position.set(side * 3.55, -0.58, 0.35);
    detail.add(missile);

    const missileTip = new THREE.Mesh(new THREE.ConeGeometry(0.105, 0.55, 10), darkMat);
    missileTip.rotation.x = -Math.PI / 2;
    missileTip.position.set(side * 3.55, -0.58, -1.35);
    detail.add(missileTip);

    const finMat = accentMat;
    const mFin1 = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.28, 0.42), finMat);
    mFin1.position.set(side * 3.55, -0.43, 1.45);
    detail.add(mFin1);
  }

  // --- Horizontal stabilisers ---
  const stabPtsR = [
    [0.52, 6.38],
    [2.95, 7.68],
    [2.95, 8.3],
    [0.72, 8.62],
  ];
  const stabPtsL = [
    [-0.52, 6.38],
    [-0.72, 8.62],
    [-2.95, 8.3],
    [-2.95, 7.68],
  ];
  const stabR = new THREE.Mesh(makeFlatShapeGeometry(stabPtsR, 0.1, 0.035, 2), wingMat);
  stabR.position.y = 0.34;
  detail.add(stabR);
  const stabL = new THREE.Mesh(makeFlatShapeGeometry(stabPtsL, 0.1, 0.035, 2), wingMat);
  stabL.position.y = 0.34;
  detail.add(stabL);

  // --- Twin canted vertical tails ---
  const tailPts = [
    [0.0, 0.0],
    [1.72, 2.32],
    [2.38, 2.32],
    [2.1, -0.14],
  ];
  const tailGeo = makeVerticalShapeGeometry(tailPts, 0.12, 0.04);
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 1.06, 0.72, 6.9);
    pivot.rotation.z = -side * 0.23;
    const tail = new THREE.Mesh(tailGeo, wingMat);
    pivot.add(tail);

    const tailBand = new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.4, 0.72, 2, 0.04), accentMat);
    tailBand.position.set(0, 2.17, 1.88);
    tailBand.rotation.y = 0.0;
    pivot.add(tailBand);

    detail.add(pivot);
  }

  // --- Canopy and cockpit ---
  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(1, 28, 18, 0, Math.PI * 2, 0, Math.PI / 2),
    canopyMat,
  );
  canopy.scale.set(0.72, 0.68, 2.3);
  canopy.position.set(0, 0.58, -4.45);
  canopy.renderOrder = 3;
  detail.add(canopy);

  const cockpitSeat = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.62, 1.35, 2, 0.12), seatMat);
  cockpitSeat.position.set(0, 0.82, -4.2);
  detail.add(cockpitSeat);

  const canopySpine = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 2.55), linesMat);
  canopySpine.position.set(0, 1.255, -4.42);
  detail.add(canopySpine);

  const canopyBow = new THREE.Mesh(new THREE.TorusGeometry(0.67, 0.035, 6, 22, Math.PI), darkMat);
  canopyBow.scale.set(1.04, 0.96, 1);
  canopyBow.position.set(0, 0.58, -3.85);
  detail.add(canopyBow);

  // --- Twin intakes ---
  for (const side of [-1, 1]) {
    const intakeBody = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.72, 2.7, 2, 0.18), darkMat);
    intakeBody.position.set(side * 1.18, -0.24, -2.25);
    detail.add(intakeBody);
    const intakeMouth = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.5, 0.05), nozzleMat);
    intakeMouth.position.set(side * 1.18, -0.24, -3.6);
    detail.add(intakeMouth);
  }

  // --- Twin engines and nozzles ---
  const nozzles = [];
  for (const side of [-1, 1]) {
    const nacelle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.48, 0.6, 3.1, 18),
      darkMat,
    );
    nacelle.rotation.x = Math.PI / 2;
    nacelle.position.set(side * 0.92, 0.02, 7.55);
    detail.add(nacelle);

    const nozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.43, 0.5, 1.15, 18, 1, true),
      nozzleMat,
    );
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(side * 0.92, 0.02, 9.55);
    detail.add(nozzle);
    nozzles.push(nozzle);

    const innerGlow = new THREE.Mesh(
      new THREE.CircleGeometry(0.37, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 0.65, 0.16) }),
    );
    innerGlow.position.set(side * 0.92, 0.02, 9.74);
    detail.add(innerGlow);

    const navLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 8, 6),
      new THREE.MeshBasicMaterial({
        color: side < 0 ? new THREE.Color(4.0, 0.25, 0.12) : new THREE.Color(0.2, 3.2, 0.55),
      }),
    );
    navLight.position.set(side * 7.14, 0.27, 1.46);
    detail.add(navLight);
  }

  // --- LEVEL 2 detail group: soot, panel lines, rivets, number 07 ---
  const details = new THREE.Group();
  details.name = 'level2-details';

  for (const side of [-1, 1]) {
    const soot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.515, 0.57, 1.55, 18, 1, true),
      sootMat,
    );
    soot.rotation.x = Math.PI / 2;
    soot.position.set(side * 0.92, 0.02, 8.85);
    details.add(soot);
  }

  // Wing panel lines.
  const addLine = (w, h, d, x, y, z, ry = 0) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), linesMat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = ry;
    details.add(mesh);
    return mesh;
  };
  for (const side of [-1, 1]) {
    addLine(4.9, 0.018, 0.045, side * 3.6, 0.282, 1.28);
    addLine(2.9, 0.018, 0.045, side * 2.15, 0.282, 0.05);
    addLine(0.045, 0.018, 2.15, side * 3.1, 0.282, 1.32, side * 0.0);
    addLine(0.045, 0.018, 1.85, side * 5.2, 0.282, 1.43, side * 0.0);
    addLine(1.9, 0.018, 0.045, side * 1.55, 0.432, 7.5);

    // Tail stripes / seams.
    addLine(0.03, 2.05, 0.04, side * 1.26, 1.82, 8.42);
  }

  // Fuselage panel rings.
  const ringData = [
    [-6.4, 0.62, 0.50],
    [-1.35, 1.15, 0.94],
    [2.35, 1.20, 0.96],
    [5.7, 1.02, 0.84],
  ];
  for (const [z, sx, sy] of ringData) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.985, 0.013, 5, 30), linesMat);
    ring.scale.set(sx, sy, 1);
    ring.position.set(0, 0, z);
    details.add(ring);
  }

  // Rivets along wing and spine seams (one instanced draw call).
  const rivetPositions = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 12; i += 1) {
      rivetPositions.push([side * (1.15 + i * 0.45), 0.296, 1.44]);
    }
    for (let i = 0; i < 8; i += 1) {
      rivetPositions.push([side * (1.1 + i * 0.38), 0.296, 0.21]);
    }
    for (let i = 0; i < 9; i += 1) {
      rivetPositions.push([side * 1.04, 0.79 + i * 0.035, -0.8 + i * 0.9]);
    }
  }
  const rivetGeo = new THREE.SphereGeometry(0.027, 5, 4);
  const rivets = new THREE.InstancedMesh(rivetGeo, rivetMat, rivetPositions.length);
  const dummy = new THREE.Object3D();
  rivetPositions.forEach((p, i) => {
    dummy.position.set(p[0], p[1], p[2]);
    dummy.updateMatrix();
    rivets.setMatrixAt(i, dummy.matrix);
  });
  rivets.instanceMatrix.needsUpdate = true;
  rivets.frustumCulled = false;
  details.add(rivets);

  // "07" markings on both wings.
  const numberTex = makeNumberTexture();
  const numberMat = new THREE.MeshBasicMaterial({
    map: numberTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const numberGeo = new THREE.PlaneGeometry(2.35, 1.75);
  for (const side of [-1, 1]) {
    const decal = new THREE.Mesh(numberGeo, numberMat);
    decal.rotation.x = -Math.PI / 2;
    decal.rotation.z = side * 0.14;
    decal.position.set(side * 4.42, 0.288, 1.52);
    details.add(decal);
  }

  detail.add(details);

  // --- Engine flames for levels below 7 ---
  const flamesGroup = new THREE.Group();
  const flames = new THREE.Group();
  const outerMat = new THREE.MeshBasicMaterial({
    color: 0xff7b2c,
    transparent: true,
    opacity: 0.8,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const innerMat = new THREE.MeshBasicMaterial({
    color: 0x67d5ff,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  for (const side of [-1, 1]) {
    const outer = new THREE.Mesh(new THREE.ConeGeometry(0.36, 2.7, 12, 1, true), outerMat);
    outer.rotation.x = Math.PI / 2;
    outer.position.set(side * 0.92, 0.02, 11.0);
    flames.add(outer);

    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.19, 1.85, 10, 1, true), innerMat);
    inner.rotation.x = Math.PI / 2;
    inner.position.set(side * 0.92, 0.02, 10.5);
    flames.add(inner);
  }
  flamesGroup.add(flames);
  detail.add(flamesGroup);

  // Only standard/physical opaque parts cast shadows.
  shadowify(detail, true, true);

  return { group: detail, details, flamesGroup, flames };
}

// ---------------------------------------------------------------------------
// Public: jet visual
// ---------------------------------------------------------------------------

export class JetVisual {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'player-jet';

    const simple = buildSimpleJet();
    this.simple = simple.group;
    this.simpleFlames = simple.flames;
    this.simpleFlameBaseZ = simple.simpleFlameBaseZ;

    const detailed = buildDetailedJet();
    this.detail = detailed.group;
    this.details = detailed.details;
    this.detailFlames = detailed.flames;
    this.detailFlameBaseZ = [11.0, 10.5];

    this.root.add(this.simple, this.detail);
    this.setLevel(9, 0);

    this._v = new THREE.Vector3();
    this._engineLocal = [
      new THREE.Vector3(-0.92, 0.02, 10.3),
      new THREE.Vector3(0.92, 0.02, 10.3),
    ];
    this._wingLocal = [
      new THREE.Vector3(-7.05, 0.34, 1.35),
      new THREE.Vector3(7.05, 0.34, 1.35),
    ];
  }

  setLevel(level, time = 0) {
    this.level = level;
    this.simple.visible = level < 1;
    this.detail.visible = level >= 1;
    this.details.visible = level >= 2;
    // At LEVEL 7+ the GPU particle pool draws the exhaust instead of cones.
    this.simpleFlames.forEach((f) => {
      f.visible = level < 1;
    });
    this.detailFlames.visible = level >= 1 && level < 7;
    this._flicker(time, 0, 0);
  }

  update(time, boost, turnInput) {
    this._flicker(time, boost, turnInput);
  }

  _flicker(time, boost, turnInput) {
    if (this.level < 1) {
      const baseZ = this.simpleFlameBaseZ;
      this.simpleFlames.forEach((f, i) => {
        if (!f.visible) return;
        const b = baseZ[i] ?? 0;
        const len = 0.85 + 0.22 * Math.sin(time * 41 + i * 2.1) + boost * 0.55;
        f.scale.set(1.0 + boost * 0.1, 1.0 + boost * 0.1, len);
        f.position.z = b + (len - 1) * 1.3;
        f.material.opacity = (i === 0 ? 0.82 : 0.95) * (0.9 + 0.1 * Math.sin(time * 53));
      });
      return;
    }
    if (this.level >= 7) return;
    const base = this.detailFlameBaseZ;
    this.detailFlames.children.forEach((f, i) => {
      const b = base[i] ?? base[0];
      const flick = 0.88 + 0.17 * Math.sin(time * (43 + i * 3.1) + i * 1.9);
      const len = flick + boost * 0.55;
      f.scale.set(1.0 + boost * 0.08, 1.0 + boost * 0.08, len);
      f.position.z = b + (len - 1) * 1.3;
      f.material.opacity = (i % 2 === 0 ? 0.8 : 0.95) * (0.9 + 0.1 * Math.sin(time * 61 + i));
    });
  }

  getEnginePositions(outA, outB) {
    this.root.updateMatrixWorld(true);
    outA.copy(this._engineLocal[0]).applyMatrix4(this.root.matrixWorld);
    outB.copy(this._engineLocal[1]).applyMatrix4(this.root.matrixWorld);
  }

  getWingtipPositions(outA, outB) {
    this.root.updateMatrixWorld(true);
    outA.copy(this._wingLocal[0]).applyMatrix4(this.root.matrixWorld);
    outB.copy(this._wingLocal[1]).applyMatrix4(this.root.matrixWorld);
  }
}

// ---------------------------------------------------------------------------
// Drone enemy visual (front = +Z so Object3D.lookAt points it forward)
// ---------------------------------------------------------------------------

export function createDroneVisual() {
  const group = new THREE.Group();
  group.name = 'hunter-drone';

  const shellMat = new THREE.MeshStandardMaterial({
    color: 0x1b242b,
    metalness: 0.72,
    roughness: 0.32,
    flatShading: true,
  });
  const plateMat = new THREE.MeshStandardMaterial({
    color: 0x3e4f5a,
    metalness: 0.65,
    roughness: 0.38,
    flatShading: true,
  });
  const glowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(5.0, 0.62, 0.22),
  });
  const rotorMat = new THREE.MeshBasicMaterial({
    color: 0x10171c,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x0c1115,
    metalness: 0.4,
    roughness: 0.6,
  });

  // Angular body.
  const bodyGeo = new THREE.OctahedronGeometry(1.55, 0);
  bodyGeo.scale(1.15, 0.52, 1.75);
  const body = new THREE.Mesh(bodyGeo, shellMat);
  group.add(body);

  const topPlate = new THREE.Mesh(new RoundedBoxGeometry(1.25, 0.26, 2.2, 2, 0.16), plateMat);
  topPlate.position.y = 0.42;
  group.add(topPlate);

  // Twin X arms.
  const armGeo = new THREE.BoxGeometry(6.2, 0.16, 0.42);
  for (const angle of [Math.PI / 4, -Math.PI / 4]) {
    const arm = new THREE.Mesh(armGeo, shellMat);
    arm.rotation.y = angle;
    arm.position.y = 0.12;
    group.add(arm);
  }

  const rotors = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const px = sx * 2.15;
      const pz = sz * 2.15;

      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 0.46, 10), plateMat);
      pod.position.set(px, 0.12, pz);
      group.add(pod);

      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.075, 6, 22), shellMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(px, 0.42, pz);
      group.add(ring);

      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.63, 20), rotorMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(px, 0.4, pz);
      group.add(disc);

      const blade = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.035, 0.11), darkMat);
      blade.position.set(px, 0.44, pz);
      group.add(blade);
      rotors.push(blade);

      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.10, 8, 6), glowMat);
      lamp.position.set(px, 0.17, pz + sz * 0.34);
      group.add(lamp);
    }
  }

  // Front eye and brow, facing +Z.
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.46, 16, 12), glowMat);
  eye.position.set(0, -0.02, 2.25);
  group.add(eye);

  const eyeSocket = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.12, 8, 20), darkMat);
  eyeSocket.position.set(0, -0.02, 2.16);
  group.add(eyeSocket);

  const brow = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.18, 0.55), plateMat);
  brow.position.set(0, 0.46, 1.55);
  brow.rotation.x = -0.22;
  group.add(brow);

  // Swept tail fins and antenna.
  for (const side of [-1, 1]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.25, 1.2), plateMat);
    fin.position.set(side * 0.98, 0.5, -1.45);
    fin.rotation.z = -side * 0.45;
    fin.rotation.x = -0.35;
    group.add(fin);
  }
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.06, 1.4, 6), darkMat);
  antenna.position.set(0, 1.15, -0.5);
  antenna.rotation.x = -0.18;
  group.add(antenna);

  group.traverse((obj) => {
    if (obj.isMesh && obj.material === shellMat) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  group.userData.rotors = rotors;
  group.userData.glowMat = glowMat;
  group.userData.baseGlow = new THREE.Color(5.0, 0.62, 0.22);
  return group;
}

// ---------------------------------------------------------------------------
// Simple rocket projectile mesh (for legacy levels)
// ---------------------------------------------------------------------------

export function createLegacyBolt(color = 0xffb055, rocket = false) {
  const geo = rocket
    ? new THREE.CylinderGeometry(0.22, 0.26, 2.4, 8)
    : new THREE.SphereGeometry(0.42, 8, 6);
  if (rocket) geo.rotateX(Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color).multiplyScalar(rocket ? 2.8 : 2.2),
  });
  return new THREE.Mesh(geo, mat);
}

export { makeFlatShapeGeometry, makeVerticalShapeGeometry };
