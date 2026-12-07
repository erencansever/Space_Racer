// Cubic Bezier curves, evaluated with de Casteljau (three rounds of lerps).
import * as THREE from 'three/webgpu';

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
const d = new THREE.Vector3(), e = new THREE.Vector3();

// point at t in [0, 1]
export function bezierPoint(p0, p1, p2, p3, t, out = new THREE.Vector3()) {
  a.lerpVectors(p0, p1, t);
  b.lerpVectors(p1, p2, t);
  c.lerpVectors(p2, p3, t);
  d.lerpVectors(a, b, t);
  e.lerpVectors(b, c, t);
  return out.lerpVectors(d, e, t);
}

// derivative dB/dt = 3 [ (1-t)^2 (p1-p0) + 2(1-t)t (p2-p1) + t^2 (p3-p2) ]
// (divide by the duration to get a velocity in units per second)
export function bezierTangent(p0, p1, p2, p3, t, out = new THREE.Vector3()) {
  const s = 1 - t;
  out.subVectors(p1, p0).multiplyScalar(3 * s * s);
  out.addScaledVector(a.subVectors(p2, p1), 6 * s * t);
  out.addScaledVector(b.subVectors(p3, p2), 3 * t * t);
  return out;
}

// one segment with a duration, advanced by dt / duration
export class BezierSegment {
  constructor(p0, p1, p2, p3, duration) {
    this.p = [p0.clone(), p1.clone(), p2.clone(), p3.clone()];
    this.T = duration;
    this.t = 0;
  }
  advance(dt) { this.t = Math.min(1, this.t + dt / this.T); return this.t >= 1; }
  point(out) { return bezierPoint(...this.p, this.t, out); }
  velocity(out) { return bezierTangent(...this.p, this.t, out).divideScalar(this.T); }
}

// smooth 0..1 easing for look-at blends
export const smooth = t => t * t * (3 - 2 * t);
