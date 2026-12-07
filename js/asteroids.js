// Asteroid field: one InstancedMesh, one draw call. Each instance has its own
// matrix (position, tumbling rotation, non-uniform scale) and its own colour.
import * as THREE from 'three/webgpu';
import { fbm, rng } from './textures.js';

export const FIELD = { x: 34, y: 22 };   // half-size of the corridor the asteroids live in

// a lumpy rock: an icosphere pushed in/out by noise (radius roughly 0.75 .. 1.15)
function rockGeometry() {
  const geo = new THREE.IcosahedronGeometry(1, 4);
  const pos = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const k = 0.75 + 0.8 * fbm(v.x * 1.7 + 5, v.y * 1.7, v.z * 1.7, 4, 9);
    v.multiplyScalar(k);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

export function makeAsteroids(count, tex, zStart, zEnd) {
  const mat = new THREE.MeshStandardNodeMaterial({
    map: tex.color, normalMap: tex.normal, normalScale: new THREE.Vector2(1.5, 1.5),
    roughness: 0.95, metalness: 0.0,
  });
  const mesh = new THREE.InstancedMesh(rockGeometry(), mat, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;   // instances are spread over 8 km, the bounding sphere would be wrong

  const list = [];
  for (let i = 0; i < count; i++) list.push({});
  const field = { mesh, list, count, zStart, zEnd };
  resetAsteroids(field, 1);
  return field;
}

// (re)place every asteroid; used at start and on restart
export function resetAsteroids(field, seed) {
  const rand = rng(seed * 1000 + 17);
  const col = new THREE.Color();
  const { list, count, zStart, zEnd, mesh } = field;
  for (let i = 0; i < count; i++) {
    const a = list[i];
    const z = zStart + (zEnd - zStart) * (i + rand() * 0.8) / count;
    a.pos = new THREE.Vector3((rand() * 2 - 1) * FIELD.x, (rand() * 2 - 1) * FIELD.y, z);
    const s = 3 + Math.pow(rand(), 1.5) * 8;                        // size 3 .. 11
    a.scale = new THREE.Vector3(s * (0.8 + rand() * 0.5), s * (0.7 + rand() * 0.5), s * (0.8 + rand() * 0.5));
    a.radius = Math.max(a.scale.x, a.scale.y, a.scale.z) * 0.95;  // bounding sphere
    a.rot = new THREE.Euler(rand() * 6.3, rand() * 6.3, rand() * 6.3);
    a.spin = new THREE.Vector3((rand() - 0.5) * 1.5, (rand() - 0.5) * 1.5, (rand() - 0.5) * 1.5);
    // about half of them drift sideways
    a.vel = rand() < 0.5 ? new THREE.Vector3((rand() - 0.5) * 14, (rand() - 0.5) * 10, (rand() - 0.5) * 6)
                         : new THREE.Vector3();
    a.alive = true;
    // per-instance colour: grey, brown or reddish, different brightness
    col.setHSL(0.03 + rand() * 0.08, 0.15 + rand() * 0.35, 0.35 + rand() * 0.35);
    a.color = col.clone();
    mesh.setColorAt(i, col);
  }
  mesh.instanceColor.needsUpdate = true;
}

const dummy = new THREE.Object3D();
export function updateAsteroids(field, dt) {
  const { list, mesh } = field;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a.alive) {
      a.rot.x += a.spin.x * dt; a.rot.y += a.spin.y * dt; a.rot.z += a.spin.z * dt;
      a.pos.addScaledVector(a.vel, dt);
      // bounce off the sides of the corridor
      if (Math.abs(a.pos.x) > FIELD.x) { a.vel.x *= -1; a.pos.x = Math.sign(a.pos.x) * FIELD.x; }
      if (Math.abs(a.pos.y) > FIELD.y) { a.vel.y *= -1; a.pos.y = Math.sign(a.pos.y) * FIELD.y; }
      dummy.position.copy(a.pos);
      dummy.rotation.copy(a.rot);
      dummy.scale.copy(a.scale);
    } else {
      dummy.scale.setScalar(0);   // destroyed: collapse the instance
    }
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
}

// ---------- collision tests (bounding spheres)

// sphere-sphere: |c1 - c2| < r1 + r2
export function spheresTouch(c1, r1, c2, r2) {
  return c1.distanceToSquared(c2) < (r1 + r2) * (r1 + r2);
}

// segment p0->p1 against a sphere: solve |p0 + t d - c|^2 = r^2 for t in [0, 1]
const d = new THREE.Vector3(), m = new THREE.Vector3();
export function segmentHitsSphere(p0, p1, c, r) {
  d.subVectors(p1, p0);
  m.subVectors(p0, c);
  const A = d.dot(d), B = 2 * m.dot(d), C = m.dot(m) - r * r;
  if (C < 0) return true;                 // already inside
  const disc = B * B - 4 * A * C;
  if (disc < 0 || A === 0) return false;  // the line misses the sphere
  const t = (-B - Math.sqrt(disc)) / (2 * A);  // first crossing
  return t >= 0 && t <= 1;
}
