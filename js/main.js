// CS405 Project 2 - Space Racer
// Three.js r187, WebGPURenderer + TSL
import * as THREE from 'three/webgpu';
import { vec2, vec3, vec4, float, atan, asin, fract, abs, select, dFdx, dFdy, texture,
         positionGeometry, uniform, pass, screenUV, mix } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

import { STAR_DIR, setAnisotropy, colorTex, dataTex, skyCanvas, planetCanvas,
         asteroidCanvases, hullCanvases, glowCanvas } from './textures.js';
import { makeShip, animateShip, shipTime } from './ship.js';
import { makeAsteroids, resetAsteroids, updateAsteroids, spheresTouch, segmentHitsSphere } from './asteroids.js';
import { makeLasers, fireLaser, updateLasers, killBolt, makeExplosions, explode, updateExplosions } from './effects.js';
import { CameraRig } from './cameras.js';

// ---------- game settings
const PLANET_R = 600;
const PLANET_POS = new THREE.Vector3(0, 0, -8600);
const WIN_R = 1.5 * PLANET_R;
const SPEED_MIN = 50, SPEED_MAX = 120, SPEED_START = 70;   // run takes ~64 s (max) to ~154 s (min)
const STEER = 28;                                          // sideways speed
const BOUNDS = { x: 30, y: 18 };
const FIRE_DELAY = 0.2;
const ASTEROID_COUNT = 60;

// ---------- renderer, scene, camera
const renderer = new THREE.WebGPURenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
await renderer.init();
document.body.appendChild(renderer.domElement);
setAnisotropy(renderer.getMaxAnisotropy());

const scene = new THREE.Scene();
// near 0.5, far 20000: the ship is ~12 units from the camera, the planet up to ~9200,
// the sky sphere is 15000. near is not smaller than needed, so depth precision is fine up close.
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.5, 20000);

// the star: a directional light (only its direction matters) + a weak fill so the night side is not pitch black
const sun = new THREE.DirectionalLight(0xfff2dd, 3.2);
sun.position.copy(STAR_DIR).multiplyScalar(1000);
scene.add(sun);
scene.add(new THREE.HemisphereLight(0x405070, 0x100808, 0.25));

// ---------- spherical mapping in TSL (adapted from Week 9 sphUV / wrapped)
// direction d -> u = atan2(d.z, d.x)/2pi + 0.5, v = asin(d.y)/pi + 0.5
const sphUV = d => vec2(atan(d.z, d.x).div(2 * Math.PI).add(0.5), asin(d.y.clamp(-1, 1)).div(Math.PI).add(0.5));
// at the seam u jumps from 1 to 0, so the derivatives there are huge -> smallest mip level, a visible line.
// Fix: also compute u shifted by 0.5 (seam on the other side) and take the derivatives of whichever is smaller.
function wrapped(tex, st) {
  const st2 = vec2(fract(st.x.add(0.5)), st.y);
  const pick = d => select(abs(d(st).x).lessThan(abs(d(st2).x)), d(st), d(st2));
  return texture(tex, st).grad(pick(dFdx), pick(dFdy));
}

// ---------- sky sphere (stars + nebula), follows the camera, no depth writes
const skyPicture = skyCanvas();
const skyTex = colorTex(skyPicture);
const sky = new THREE.Mesh(new THREE.SphereGeometry(15000, 64, 32),
  new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false }));
sky.material.colorNode = wrapped(skyTex, sphUV(positionGeometry.normalize()));
sky.renderOrder = -1;
sky.frustumCulled = false;
scene.add(sky);

// the same picture as an environment map for the ship (reflections)
const envTex = colorTex(skyPicture);
envTex.mapping = THREE.EquirectangularReflectionMapping;

// ---------- target planet: our own spherical UVs from the OBJECT-space position,
// so the texture turns with the planet
const planetTex = colorTex(planetCanvas());
const planet = new THREE.Mesh(new THREE.SphereGeometry(PLANET_R, 96, 64),
  new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0 }));
planet.material.colorNode = wrapped(planetTex, sphUV(positionGeometry.normalize()));
planet.position.copy(PLANET_POS);
planet.rotation.z = 0.3;   // tilted axis
scene.add(planet);

// ---------- ship
const hullT = hullCanvases();
const ship = makeShip({
  color: colorTex(hullT.color), normal: dataTex(hullT.normal),
  rough: dataTex(hullT.rough), emissive: colorTex(hullT.emissive),
}, envTex);
scene.add(ship.root);

// ---------- asteroids, lasers, explosions
const rockT = asteroidCanvases();
const field = makeAsteroids(ASTEROID_COUNT, { color: colorTex(rockT.color, 2), normal: dataTex(rockT.normal, 2) }, -300, -7700);
scene.add(field.mesh);
const lasers = makeLasers(scene);
const explosions = makeExplosions(scene, colorTex(glowCanvas()));

const rig = new CameraRig(camera, ship);

// ---------- post-processing: scene pass -> bloom -> vignette + red flash when hit
const pipeline = new THREE.RenderPipeline(renderer);
const scenePass = pass(scene, camera);
const sceneColor = scenePass.getTextureNode('output');
const glow = bloom(sceneColor, 0.9, 0.4, 0.85);
const hitFlash = uniform(0);
const fromCentre = screenUV.sub(0.5).length();
const vignette = float(1).sub(fromCentre.mul(0.9).pow(2.5));
let outColor = sceneColor.rgb.add(glow.rgb).mul(vignette);
outColor = mix(outColor, vec3(0.9, 0.05, 0.05), hitFlash.mul(fromCentre.mul(1.2).add(0.15)).clamp(0, 1));
pipeline.outputNode = vec4(outColor, 1);

// ---------- game state
// start -> intro -> playing <-> paused, playing/paused -> god -> (return curve) -> playing, -> over / win
let state = 'start';
const game = { lives: 3, score: 0, speed: SPEED_START, vx: 0, vy: 0, invuln: 0, time: 0, clock: 0, side: 0 };
const shipVel = new THREE.Vector3();

function restart() {
  ship.root.position.set(0, 0, 0);
  ship.bank.rotation.set(0, 0, 0);
  ship.root.visible = true;
  Object.assign(game, { lives: 3, score: 0, speed: SPEED_START, vx: 0, vy: 0, invuln: 0, time: 0 });
  shipVel.set(0, 0, 0);
  for (const b of lasers.pool) killBolt(b);
  resetAsteroids(field, 1);
  hitFlash.value = 0;
  rig.startIntro();
  rig.updateIntro(0);
}

function setState(s) {
  state = s;
  for (const id of ['start', 'paused', 'god', 'over', 'win'])
    document.getElementById(id).style.display = id === s ? 'block' : 'none';
  if (s === 'over' || s === 'win') document.getElementById(s + 'Score').textContent = game.score;
}

// ---------- input
const key = {};
addEventListener('keydown', e => {
  key[e.code] = true;
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  if (e.repeat) return;
  switch (e.code) {
    case 'Enter':
      if (state === 'start') setState('intro');
      else if (state === 'intro') { rig.skipIntro(); setState('playing'); }
      break;
    case 'KeyP':
      if (state === 'playing') setState('paused');
      else if (state === 'paused') setState('playing');
      break;
    case 'KeyG':
      if (state === 'playing' || state === 'paused') { rig.startFree(); setState('god'); }
      else if (state === 'god' && rig.free) rig.startReturn();   // fly back, then play
      break;
    case 'KeyC':
      if (state === 'playing') rig.toggleView(shipVel);
      break;
    case 'KeyR':
      if (state !== 'start') { restart(); setState('intro'); }
      break;
  }
});
addEventListener('keyup', e => { key[e.code] = false; });
addEventListener('blur', () => { for (const k in key) key[k] = false; });

// mouse drag to look around in God mode
const cv = renderer.domElement;
let dragging = false, lastX = 0, lastY = 0;
cv.addEventListener('pointerdown', e => {
  if (state !== 'god') return;
  dragging = true; lastX = e.clientX; lastY = e.clientY; cv.setPointerCapture(e.pointerId);
});
cv.addEventListener('pointermove', e => {
  if (!dragging) return;
  rig.turnFree(e.clientX - lastX, e.clientY - lastY);
  lastX = e.clientX; lastY = e.clientY;
});
cv.addEventListener('pointerup', () => { dragging = false; });

// ---------- gameplay update (only while playing; otherwise dt = 0 and nothing moves)
const firePoint = new THREE.Vector3();

function updateShip(dt) {
  const sx = (key.ArrowRight ? 1 : 0) - (key.ArrowLeft ? 1 : 0);
  const sy = (key.ArrowUp ? 1 : 0) - (key.ArrowDown ? 1 : 0);
  game.vx += (sx * STEER - game.vx) * Math.min(1, dt * 5);
  game.vy += (sy * STEER - game.vy) * Math.min(1, dt * 5);
  if (key.KeyW) game.speed += 40 * dt;
  if (key.KeyS) game.speed -= 40 * dt;
  game.speed = THREE.MathUtils.clamp(game.speed, SPEED_MIN, SPEED_MAX);

  const p = ship.root.position;
  p.x += game.vx * dt; p.y += game.vy * dt; p.z -= game.speed * dt;
  if (Math.abs(p.x) > BOUNDS.x) { p.x = Math.sign(p.x) * BOUNDS.x; game.vx = 0; }
  if (Math.abs(p.y) > BOUNDS.y) { p.y = Math.sign(p.y) * BOUNDS.y; game.vy = 0; }
  shipVel.set(game.vx, game.vy, -game.speed);

  // fire from the two wing cannons in turn
  if (key.Space && lasers.cooldown <= 0) {
    ship.cannons[game.side].getWorldPosition(firePoint);
    firePoint.z -= 0.8;
    fireLaser(lasers, firePoint, game.speed);
    lasers.cooldown = FIRE_DELAY;
    game.side = 1 - game.side;
  }
}

function hitShip(a) {
  a.alive = false;
  explode(explosions, a.pos, a.radius, a.color);
  game.lives--;
  hitFlash.value = 1;
  if (game.lives <= 0) {
    ship.root.visible = false;
    explode(explosions, ship.root.position, 6, new THREE.Color(1, 0.6, 0.3));
    setState('over');
  } else game.invuln = 2.0;
}

function updateGame(dt) {
  game.time += dt;
  updateShip(dt);

  // laser bolts: test the segment each bolt moved this frame
  updateLasers(lasers, dt, (bolt, p0, p1) => {
    for (const a of field.list) {
      if (a.alive && segmentHitsSphere(p0, p1, a.pos, a.radius)) {
        a.alive = false;
        game.score++;
        explode(explosions, a.pos, a.radius, a.color);
        return true;
      }
    }
    return false;
  });

  // ship vs asteroids
  if (game.invuln > 0) {
    game.invuln -= dt;
    ship.root.visible = game.invuln <= 0 || Math.floor(game.invuln * 10) % 2 === 0;   // blink
  } else {
    for (const a of field.list)
      if (a.alive && spheresTouch(ship.root.position, ship.radius, a.pos, a.radius)) { hitShip(a); break; }
  }

  if (state === 'playing' && ship.root.position.distanceTo(PLANET_POS) < WIN_R) setState('win');
}

// ---------- HUD
const hud = {
  lives: document.getElementById('lives'), score: document.getElementById('score'),
  dist: document.getElementById('dist'), speed: document.getElementById('speed'),
  time: document.getElementById('time'), view: document.getElementById('view'),
};
function updateHUD() {
  hud.lives.textContent = '♥'.repeat(Math.max(0, game.lives)) + '♡'.repeat(3 - Math.max(0, game.lives));
  hud.score.textContent = game.score;
  hud.dist.textContent = Math.max(0, Math.round(ship.root.position.distanceTo(PLANET_POS) - WIN_R));
  hud.speed.textContent = Math.round(game.speed);
  hud.time.textContent = game.time.toFixed(1);
  hud.view.textContent = state === 'god' ? 'god mode' : rig.view;
}

// ---------- resize
function resize() {
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// ---------- main loop. Pausing = game dt is 0, but we keep rendering.
restart();
setState('start');
let last = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const realDt = Math.min(0.05, (now - last) / 1000);
  last = now;

  const playing = state === 'playing';
  const dt = playing ? realDt : 0;                       // game clock
  const worldDt = (state === 'start' || state === 'intro' || state === 'over' || state === 'win') ? realDt : dt;

  if (playing) updateGame(dt);
  game.clock += worldDt;
  shipTime.value = game.clock;

  updateAsteroids(field, worldDt);
  updateExplosions(explosions, worldDt);
  planet.rotation.y += 0.02 * worldDt;
  if (state !== 'over' && state !== 'win') animateShip(ship, worldDt, game.vx, game.vy, (game.speed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN), game.clock);
  else shipVel.set(0, 0, 0);
  hitFlash.value = Math.max(0, hitFlash.value - worldDt * 2.5);

  // cameras
  if (state === 'intro') {
    if (rig.update(realDt, shipVel)) setState('playing');
  } else if (state === 'god') {
    if (rig.free) rig.updateFree(realDt, key);
    else if (rig.updateReturn(realDt)) setState('playing');
  } else if (state !== 'start' && state !== 'paused') {
    rig.update(worldDt, shipVel);
  }

  sky.position.copy(camera.position);
  updateHUD();
  pipeline.render();
});
