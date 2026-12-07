// Every game camera motion goes through a cubic Bezier from bezier.js:
//  - intro fly-in (two segments, C1 at the joint, in the ship's frame)
//  - chase camera (position and look-at target trail the ship along short curves)
//  - switching chase <-> cockpit (curve in the ship's frame)
//  - God mode: free flying, then a curve back to the game camera
import * as THREE from 'three/webgpu';
import { BezierSegment, smooth } from './bezier.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const CHASE_OFFSET = V(0, 5, 16);    // behind and above the ship
const CHASE_LOOK = V(0, 3.5, -30);     // a point ahead of the ship
const CHASE_T = 0.5;                   // duration of each chase curve (s)
const SWITCH_T = 0.9;                  // chase <-> cockpit transition (s)

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmpUp = new THREE.Vector3();

export class CameraRig {
  constructor(camera, ship) {
    this.cam = camera;
    this.ship = ship;
    this.look = new THREE.Vector3();   // current look-at point
    this.vel = new THREE.Vector3();    // current camera velocity (world)
    this.lookVel = new THREE.Vector3();
    this.mode = 'intro';               // intro | chase | toCockpit | cockpit | toChase
    this.view = 'chase';               // which view C has selected
    this.free = null;                  // God mode state
    this.back = null;                  // God mode return curve
  }

  // ---------- intro: two Bezier segments in the ship's frame (the ship waits at the start)
  startIntro() {
    const T1 = 3.0, T2 = 2.5;
    const a0 = V(-45, 25, -90), a1 = V(-70, 10, -20), a2 = V(-35, 8, 40), a3 = V(0, 6, 35);
    // C1 at the joint: b1 - a3 = (a3 - a2) * T2 / T1   (same velocity at the switch)
    const b1 = a3.clone().add(tmp.subVectors(a3, a2).multiplyScalar(T2 / T1));
    const b3 = CHASE_OFFSET.clone(), b2 = b3.clone().add(V(4, 1.5, 6));
    this.intro = [new BezierSegment(a0, a1, a2, a3, T1), new BezierSegment(a3, b1, b2, b3, T2)];
    this.introIdx = 0;
    this.introTime = 0;
    this.mode = 'intro';
    this.view = 'chase';
    this.cam.up.set(0, 1, 0);
  }

  // returns true when the fly-in is over
  updateIntro(dt) {
    const seg = this.intro[this.introIdx];
    const done = seg.advance(dt);
    seg.point(tmp);
    seg.velocity(this.vel);
    const shipPos = this.ship.root.position;
    this.cam.position.copy(shipPos).add(tmp);
    // look at the ship, turning to the chase look-at point near the end
    this.introTime += dt;
    const k = smooth(Math.min(1, Math.max(0, (this.introTime - 3.0) / 2.5)));
    this.look.copy(shipPos).lerp(tmp2.copy(shipPos).add(CHASE_LOOK), k);
    this.cam.lookAt(this.look);
    if (done) {
      if (this.introIdx === 0) this.introIdx = 1;
      else { this.toChaseMode(); return true; }
    }
    return false;
  }

  skipIntro() {
    const p = this.ship.root.position;
    this.cam.position.copy(p).add(CHASE_OFFSET);
    this.look.copy(p).add(CHASE_LOOK);
    this.vel.set(0, 0, 0);
    this.cam.lookAt(this.look);
    this.toChaseMode();
  }

  toChaseMode() { this.mode = 'chase'; this.chase = null; this.lookCurve = null; }

  // ---------- chase camera
  // A new curve is built every CHASE_T/2 s and never runs to its end:
  // P0 = where the camera is, P1 = P0 + v T/3 (keeps the velocity, so C1),
  // P3 = where the offset point will be after T s, P2 = P3 - shipVel T/3 (arrive moving with the ship).
  updateChase(dt, shipVel) {
    if (!this.chase || this.chase.t >= 0.5) {
      const T = CHASE_T, p = this.ship.root.position;
      const p3 = tmp.copy(p).addScaledVector(shipVel, T).add(CHASE_OFFSET);
      const p2 = tmp2.copy(p3).addScaledVector(shipVel, -T / 3);
      this.chase = new BezierSegment(this.cam.position, this.cam.position.clone().addScaledVector(this.vel, T / 3), p2, p3, T);
      const l3 = tmp.copy(p).addScaledVector(shipVel, T).add(CHASE_LOOK);
      const l2 = tmp2.copy(l3).addScaledVector(shipVel, -T / 3);
      this.lookCurve = new BezierSegment(this.look, this.look.clone().addScaledVector(this.lookVel, T / 3), l2, l3, T);
    }
    this.chase.advance(dt); this.lookCurve.advance(dt);
    this.chase.point(this.cam.position); this.chase.velocity(this.vel);
    this.lookCurve.point(this.look); this.lookCurve.velocity(this.lookVel);
    this.cam.up.set(0, 1, 0);
    this.cam.lookAt(this.look);
  }

  // ---------- cockpit (rigid) and the transitions, in the ship's frame
  cockpitLocal(out) {   // eye position relative to ship.root
    return out.copy(this.ship.eye.position).applyEuler(this.ship.bank.rotation);
  }
  cockpitLookLocal(out) {
    return out.set(0, 0.6, -60).applyEuler(this.ship.bank.rotation);
  }
  shipUp(out) { return out.set(0, 1, 0).applyEuler(this.ship.bank.rotation); }

  toggleView(shipVel) {
    if (this.mode === 'intro') return;
    const p = this.ship.root.position;
    const p0 = tmp.subVectors(this.cam.position, p);
    const v0 = tmp2.subVectors(this.vel, shipVel);          // velocity relative to the ship
    const p1 = p0.clone().addScaledVector(v0, SWITCH_T / 3);
    this.switchLook0 = this.look.clone().sub(p);
    if (this.view === 'chase') {
      this.view = 'cockpit'; this.mode = 'toCockpit';
      const p3 = this.cockpitLocal(new THREE.Vector3());
      this.switchCurve = new BezierSegment(p0, p1, p3.clone().add(V(0, 1.2, 4)), p3, SWITCH_T);
    } else {
      this.view = 'chase'; this.mode = 'toChase';
      this.switchCurve = new BezierSegment(p0, p1, CHASE_OFFSET.clone().add(V(0, 1.5, -3)), CHASE_OFFSET, SWITCH_T);
    }
  }

  updateSwitch(dt, shipVel) {
    const c = this.switchCurve, p = this.ship.root.position;
    // the end point follows the ship (bank changes the cockpit position a little)
    if (this.mode === 'toCockpit') {
      this.cockpitLocal(c.p[3]);
      c.p[2].copy(c.p[3]).add(V(0, 1.2, 4));
    }
    const done = c.advance(dt);
    const k = smooth(c.t);
    c.point(tmp);
    this.cam.position.copy(p).add(tmp);
    c.velocity(this.vel).add(shipVel);
    const lookEnd = this.mode === 'toCockpit' ? this.cockpitLookLocal(tmp2) : tmp2.copy(CHASE_LOOK);
    this.look.copy(this.switchLook0).lerp(lookEnd, k).add(p);
    this.lookVel.copy(shipVel);
    if (this.mode === 'toCockpit') this.cam.up.set(0, 1, 0).lerp(this.shipUp(tmpUp), k).normalize();
    else this.cam.up.set(0, 1, 0);
    this.cam.lookAt(this.look);
    if (done) {
      if (this.mode === 'toCockpit') this.mode = 'cockpit';
      else this.toChaseMode();
    }
  }

  updateCockpit(shipVel) {
    const p = this.ship.root.position;
    this.cam.position.copy(p).add(this.cockpitLocal(tmp));
    this.look.copy(p).add(this.cockpitLookLocal(tmp));
    this.vel.copy(shipVel); this.lookVel.copy(shipVel);
    this.shipUp(this.cam.up);
    this.cam.lookAt(this.look);
  }

  // one call per frame while the game camera is in charge
  update(dt, shipVel) {
    if (this.mode === 'intro') return this.updateIntro(dt);
    if (this.mode === 'chase') this.updateChase(dt, shipVel);
    else if (this.mode === 'cockpit') this.updateCockpit(shipVel);
    else this.updateSwitch(dt, shipVel);
    return false;
  }

  // ---------- God mode (free camera, adapted from the Week 9 free camera)
  startFree() {
    this.saved = { pos: this.cam.position.clone(), look: this.look.clone(), up: this.cam.up.clone() };
    const dir = this.cam.getWorldDirection(new THREE.Vector3());
    this.free = { yaw: Math.atan2(dir.x, dir.z), pitch: Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)), vel: new THREE.Vector3() };
    this.cam.up.set(0, 1, 0);
    this.back = null;
  }
  turnFree(dx, dy) {
    if (!this.free) return;
    this.free.yaw -= dx * 0.004;
    this.free.pitch = THREE.MathUtils.clamp(this.free.pitch - dy * 0.004, -1.5, 1.5);
  }
  freeDir(out) {
    const { yaw, pitch } = this.free;
    return out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
  }
  updateFree(dt, key) {
    const fwd = this.freeDir(new THREE.Vector3());
    const right = V(-Math.cos(this.free.yaw), 0, Math.sin(this.free.yaw));
    const move = new THREE.Vector3();
    if (key.KeyW) move.add(fwd);
    if (key.KeyS) move.sub(fwd);
    if (key.KeyD) move.add(right);
    if (key.KeyA) move.sub(right);
    if (key.KeyE) move.y += 1;
    if (key.KeyQ) move.y -= 1;
    const speed = key.ShiftLeft || key.ShiftRight ? 250 : 40;
    this.free.vel.copy(move).multiplyScalar(speed);
    this.cam.position.addScaledVector(this.free.vel, dt);
    this.cam.lookAt(tmp.copy(this.cam.position).add(fwd));
  }

  // G pressed again: fly back to the saved game camera along a Bezier
  startReturn() {
    const s = this.saved, p0 = this.cam.position.clone();
    const dist = p0.distanceTo(s.pos);
    const T = THREE.MathUtils.clamp(dist / 60, 1.0, 3.0);
    const p1 = p0.clone().addScaledVector(this.free.vel, T / 3);   // keep the current velocity
    const viewDir = tmp.subVectors(s.look, s.pos).normalize();
    const p2 = s.pos.clone().addScaledVector(viewDir, -Math.min(15, dist / 3));   // arrive along the view direction
    this.back = new BezierSegment(p0, p1, p2, s.pos, T);
    this.backLook0 = this.cam.position.clone().add(this.freeDir(tmp2).multiplyScalar(20));
    this.free = null;
  }
  // returns true when the camera is back
  updateReturn(dt) {
    const done = this.back.advance(dt);
    const k = smooth(this.back.t);
    this.back.point(this.cam.position);
    this.cam.up.set(0, 1, 0).lerp(this.saved.up, k).normalize();
    this.cam.lookAt(tmp.copy(this.backLook0).lerp(this.saved.look, k));
    if (done) { this.back = null; this.cam.up.copy(this.saved.up); this.cam.lookAt(this.saved.look); }
    return done;
  }
}
