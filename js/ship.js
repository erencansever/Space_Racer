// The spaceship as a scene graph:
// root (position) -> bank (roll/pitch) -> hull -> wing -> engine -> flame
import * as THREE from 'three/webgpu';
import { vec3, float, sin, uniform, positionGeometry } from 'three/tsl';

// game clock for the flame flicker, so it freezes when the game is paused
export const shipTime = uniform(0);

export function makeShip(tex, envMap) {
  const root = new THREE.Group();      // moved by the game, never rotated
  const bank = new THREE.Group();      // tilts when steering
  root.add(bank);

  // hull material: colour + normal + roughness + emissive maps, reflects the sky
  const hullMat = new THREE.MeshStandardNodeMaterial({
    map: tex.color, normalMap: tex.normal, roughnessMap: tex.rough,
    emissiveMap: tex.emissive, emissive: 0xffffff, emissiveIntensity: 2.5,
    metalness: 0.6, roughness: 1.0, envMap, envMapIntensity: 1.5,
  });
  const darkMat = new THREE.MeshStandardNodeMaterial({ color: 0x33363d, metalness: 0.8, roughness: 0.4, envMap });
  // cockpit glass: a near-perfect mirror of the sky
  const glassMat = new THREE.MeshStandardNodeMaterial({ color: 0x8fb8ff, metalness: 1.0, roughness: 0.05, envMap, envMapIntensity: 2 });

  const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.8, 4, 16), hullMat);
  hull.rotation.x = -Math.PI / 2;      // cylinder axis y -> -z (front), hull z -> up
  bank.add(hull);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.6, 16), hullMat);
  nose.position.y = 2.8;               // in hull space +y is the front
  hull.add(nose);

  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.45, 20, 12), glassMat);
  canopy.scale.set(1, 1.8, 0.8);
  canopy.position.set(0, 0.8, 0.45);   // hull space: +y front, +z up
  hull.add(canopy);

  const wings = [], flames = [], cannons = [];
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.6, 0.14), hullMat);
    wing.position.set(side * 1.9, -0.6, -0.1);
    wing.rotation.y = side * 0.12;     // a little dihedral
    hull.add(wing);
    wings.push(wing);

    const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.35, 1.6, 12), darkMat);
    engine.position.set(side * 1.0, -0.5, 0);
    wing.add(engine);

    // flame: brighter than 1 so the bloom pass picks it up; flickers in the shader
    const flameMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const along = positionGeometry.y.add(0.6);                   // 0 at the nozzle, 1.2 at the tip
    flameMat.colorNode = vec3(1.0, 0.55, 0.2).mul(float(3).sub(along.mul(2)));
    flameMat.opacityNode = float(1).sub(along.mul(0.7)).mul(sin(shipTime.mul(60).add(side)).mul(0.15).add(0.85));
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.25, 1.2, 12), flameMat);
    flame.rotation.x = Math.PI;        // tip points backwards
    flame.position.y = -1.4;
    engine.add(flame);
    flames.push(flame);

    const cannon = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.2, 8), darkMat);
    cannon.position.set(side * 1.5, 0.7, 0);
    wing.add(cannon);
    cannons.push(cannon);
  }

  // cockpit camera point and where it looks (bank space)
  const eye = new THREE.Object3D();
  eye.position.set(0, 1.15, -0.8);
  bank.add(eye);

  return { root, bank, hull, wings, flames, cannons, eye, radius: 1.8 };
}

// called every frame: banking and flame length
export function animateShip(ship, dt, vx, vy, speedFrac, t) {
  const roll = -vx * 0.03, pitch = vy * 0.02;
  ship.bank.rotation.z += (roll - ship.bank.rotation.z) * Math.min(1, dt * 6);
  ship.bank.rotation.x += (pitch - ship.bank.rotation.x) * Math.min(1, dt * 6);
  for (let i = 0; i < ship.flames.length; i++) {
    const f = 0.7 + speedFrac * 1.1 + 0.12 * Math.sin(t * 37 + i * 2);
    ship.flames[i].scale.set(1, f, 1);
    ship.flames[i].position.y = -0.8 - 0.6 * f;   // keep the base at the nozzle
  }
}
