// Laser bolts and explosions (rock fragments + a flash sprite)
import * as THREE from 'three/webgpu';
import { vec3, uv, texture, uniform } from 'three/tsl';

// ---------- lasers
const BOLT_SPEED = 300;     // added to the ship's speed
const BOLT_RANGE = 700;

export function makeLasers(scene) {
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.colorNode = vec3(4.0, 0.4, 0.3);   // > 1: bright enough for the bloom threshold
  const geo = new THREE.CylinderGeometry(0.25, 0.25, 10, 6);
  geo.rotateX(Math.PI / 2);              // along z
  const pool = [];
  for (let i = 0; i < 40; i++) {
    const m = new THREE.Mesh(geo, mat);
    m.visible = false;
    scene.add(m);
    pool.push({ mesh: m, alive: false, prev: new THREE.Vector3(), vel: new THREE.Vector3(), dist: 0 });
  }
  return { pool, cooldown: 0, side: 0 };
}

export function fireLaser(lasers, from, shipSpeed) {
  const b = lasers.pool.find(b => !b.alive);
  if (!b) return;
  b.alive = true; b.dist = 0;
  b.mesh.position.copy(from);
  b.prev.copy(from);
  b.vel.set(0, 0, -(shipSpeed + BOLT_SPEED));
  b.mesh.visible = true;
}

// moves the bolts; onMove(bolt, p0, p1) does the hit test for this frame's segment
export function updateLasers(lasers, dt, onMove) {
  lasers.cooldown = Math.max(0, lasers.cooldown - dt);
  for (const b of lasers.pool) {
    if (!b.alive) continue;
    b.prev.copy(b.mesh.position);
    b.mesh.position.addScaledVector(b.vel, dt);
    b.dist += b.vel.length() * dt;
    if (onMove(b, b.prev, b.mesh.position) || b.dist > BOLT_RANGE) killBolt(b);
  }
}
export function killBolt(b) { b.alive = false; b.mesh.visible = false; }

// ---------- explosions
export function makeExplosions(scene, glowTex) {
  // fragments: a second, small InstancedMesh
  const N = 300;
  const fragMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
  const frags = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.6), fragMat, N);
  frags.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  frags.frustumCulled = false;
  const white = new THREE.Color(1, 1, 1);
  for (let i = 0; i < N; i++) frags.setColorAt(i, white);
  scene.add(frags);
  const fragData = [];
  for (let i = 0; i < N; i++)
    fragData.push({ life: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: new THREE.Euler(), spin: new THREE.Vector3(), size: 1 });

  // flashes: sprites whose alpha comes from a texture (soft round spot)
  const flashes = [];
  for (let i = 0; i < 10; i++) {
    const fade = uniform(1);
    const mat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const g = texture(glowTex, uv());
    mat.colorNode = g.rgb.mul(3);
    mat.opacityNode = g.a.mul(fade);
    const s = new THREE.Sprite(mat);
    s.visible = false;
    scene.add(s);
    flashes.push({ sprite: s, fade, life: 0, size: 1 });
  }
  return { frags, fragData, flashes, next: 0 };
}

export function explode(ex, pos, size, color) {
  // flash
  const f = ex.flashes.find(f => f.life <= 0) || ex.flashes[0];
  f.life = 1; f.size = size; f.sprite.position.copy(pos); f.sprite.visible = true;
  // fragments
  let n = 0;
  for (let i = 0; i < ex.fragData.length && n < 16; i++) {
    const p = ex.fragData[i];
    if (p.life > 0) continue;
    p.life = 1.2 + Math.random() * 0.6;
    p.pos.copy(pos);
    p.vel.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize()
      .multiplyScalar(8 + Math.random() * 18 * size / 5);
    p.spin.set(Math.random() * 8, Math.random() * 8, Math.random() * 8);
    p.size = (0.4 + Math.random()) * size / 4;
    ex.frags.setColorAt(i, color);
    n++;
  }
  ex.frags.instanceColor.needsUpdate = true;
}

const dummy = new THREE.Object3D();
export function updateExplosions(ex, dt) {
  for (let i = 0; i < ex.fragData.length; i++) {
    const p = ex.fragData[i];
    if (p.life > 0) {
      p.life -= dt;
      p.pos.addScaledVector(p.vel, dt);
      p.rot.x += p.spin.x * dt; p.rot.y += p.spin.y * dt;
      dummy.position.copy(p.pos);
      dummy.rotation.copy(p.rot);
      dummy.scale.setScalar(p.size * Math.min(1, p.life));   // shrink at the end
    } else dummy.scale.setScalar(0);
    dummy.updateMatrix();
    ex.frags.setMatrixAt(i, dummy.matrix);
  }
  ex.frags.instanceMatrix.needsUpdate = true;

  for (const f of ex.flashes) {
    if (f.life <= 0) continue;
    f.life -= dt * 1.8;
    const k = 1 - Math.max(0, f.life);
    f.sprite.scale.setScalar(f.size * (1 + 3 * k));
    f.fade.value = Math.max(0, f.life);
    if (f.life <= 0) f.sprite.visible = false;
  }
}
