// All textures are drawn on a 2D canvas at startup, so there are no image files to license.
import * as THREE from 'three/webgpu';

export const STAR_DIR = new THREE.Vector3(1, 0.3, 0.05).normalize(); // direction towards the star

let maxAniso = 1;
export function setAnisotropy(n) { maxAniso = n; }

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

// colour pictures are stored in sRGB, data pictures (normals, roughness) are linear
export function colorTex(canvas, repeat = 1) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  setupTex(t, repeat);
  return t;
}
export function dataTex(canvas, repeat = 1) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.NoColorSpace;
  setupTex(t, repeat);
  return t;
}
function setupTex(t, repeat) {
  // mipmaps for anything seen from far away; trilinear filtering between levels
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = maxAniso;
  if (repeat !== 1) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat, repeat);
  }
}

// ---------- small value noise (3D), used for the sky, the planet and the asteroids
function hash(x, y, z, seed) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 144665) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
export function noise3(x, y, z, seed = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const fx = x - xi, fy = y - yi, fz = z - zi;
  const s = t => t * t * (3 - 2 * t);
  const u = s(fx), v = s(fy), w = s(fz);
  const lerp = (a, b, t) => a + (b - a) * t;
  const c = (i, j, k) => hash(xi + i, yi + j, zi + k, seed);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
export function fbm(x, y, z, octaves, seed = 0) {
  let sum = 0, amp = 0.5, f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * f, y * f, z * f, seed + i);
    amp *= 0.5; f *= 2.0;
  }
  return sum;
}

// simple seeded random
export function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// equirectangular picture: column -> longitude, row -> latitude (top row = north pole).
// Same convention as sphUV in main.js: u = atan2(z, x)/2pi + 0.5, v = asin(y)/pi + 0.5
function dirOf(i, j, w, h) {
  const lat = (0.5 - (j + 0.5) / h) * Math.PI;
  const lon = ((i + 0.5) / w - 0.5) * 2 * Math.PI;
  return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
}
function pixelOf(d, w, h) {
  const u = Math.atan2(d.z, d.x) / (2 * Math.PI) + 0.5;
  const v = Math.asin(d.y) / Math.PI + 0.5;
  return [u * w, (1 - v) * h];
}

// ---------- sky: nebula + stars + the star glow
export function skyCanvas(w = 2048, h = 1024) {
  const [c, g] = makeCanvas(w, h);
  g.fillStyle = '#020208';
  g.fillRect(0, 0, w, h);

  // nebula on a small canvas, then scaled up (smooth anyway)
  const nw = 512, nh = 256;
  const [nc, ng] = makeCanvas(nw, nh);
  const img = ng.createImageData(nw, nh);
  for (let j = 0; j < nh; j++) {
    for (let i = 0; i < nw; i++) {
      const [x, y, z] = dirOf(i, j, nw, nh);
      const n1 = fbm(x * 2 + 3, y * 2, z * 2, 5, 11);
      const n2 = fbm(x * 3, y * 3 + 7, z * 3, 4, 23);
      const a = Math.max(0, n1 - 0.42) * 2.4;   // purple clouds
      const b = Math.max(0, n2 - 0.47) * 2.2;   // teal clouds
      const k = (j * nw + i) * 4;
      img.data[k] = Math.min(255, 255 * (0.55 * a + 0.05 * b));
      img.data[k + 1] = Math.min(255, 255 * (0.12 * a + 0.35 * b));
      img.data[k + 2] = Math.min(255, 255 * (0.75 * a + 0.5 * b));
      img.data[k + 3] = 255;
    }
  }
  ng.putImageData(img, 0, 0);
  g.globalCompositeOperation = 'lighter';
  g.drawImage(nc, 0, 0, w, h);

  // stars: random directions on the sphere (not random pixels, those bunch up at the poles)
  const rand = rng(7);
  for (let s = 0; s < 9000; s++) {
    const y = rand() * 2 - 1, a = rand() * Math.PI * 2, r = Math.sqrt(1 - y * y);
    const [px, py] = pixelOf({ x: r * Math.cos(a), y, z: r * Math.sin(a) }, w, h);
    const bright = Math.pow(rand(), 3);
    const size = bright > 0.7 ? 2 : 1;
    const col = 160 + Math.floor(95 * bright);
    g.fillStyle = `rgb(${col},${col},${Math.min(255, col + 20)})`;
    g.fillRect(px, py, size, size);
  }

  // glow of the star that lights the scene
  const [sx, sy] = pixelOf(STAR_DIR, w, h);
  const glow = g.createRadialGradient(sx, sy, 0, sx, sy, 90);
  glow.addColorStop(0, 'rgba(255,250,230,1)');
  glow.addColorStop(0.08, 'rgba(255,230,180,0.9)');
  glow.addColorStop(0.3, 'rgba(255,170,90,0.25)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = glow;
  g.fillRect(sx - 90, sy - 90, 180, 180);
  g.globalCompositeOperation = 'source-over';
  return c;
}

// ---------- planet: oceans, land, ice caps (equirectangular)
export function planetCanvas(w = 1024, h = 512) {
  const [c, g] = makeCanvas(w, h);
  const img = g.createImageData(w, h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const [x, y, z] = dirOf(i, j, w, h);
      const n = fbm(x * 2.2, y * 2.2, z * 2.2, 6, 3);
      const detail = fbm(x * 9, y * 9, z * 9, 3, 50);
      let r, gg, b;
      if (n < 0.5) {               // ocean, darker when deeper
        const d = n / 0.5;
        r = 15 + 20 * d; gg = 40 + 60 * d; b = 90 + 70 * d;
      } else if (n < 0.53) {       // beach
        r = 190; gg = 170; b = 120;
      } else {                     // land: green to rusty brown
        const t = Math.min(1, (n - 0.53) * 5);
        r = 70 + 110 * t; gg = 110 - 20 * t; b = 50 + 10 * t;
        r *= 0.8 + 0.4 * detail; gg *= 0.8 + 0.4 * detail;
      }
      const ice = Math.abs(y) + 0.08 * (detail - 0.5);
      if (ice > 0.82) { r = gg = 235; b = 245; }
      const k = (j * w + i) * 4;
      img.data[k] = r; img.data[k + 1] = gg; img.data[k + 2] = b; img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

// ---------- height field -> normal map (central differences, wraps around so it tiles)
function heightToNormal(H, n, strength) {
  const [c, g] = makeCanvas(n, n);
  const img = g.createImageData(n, n);
  const at = (i, j) => H[((j + n) % n) * n + ((i + n) % n)];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let nx = (at(i - 1, j) - at(i + 1, j)) * strength;
      let ny = (at(i, j + 1) - at(i, j - 1)) * strength;   // canvas y goes down, texture v goes up
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const k = (j * n + i) * 4;
      img.data[k] = (nx * 0.5 + 0.5) * 255;
      img.data[k + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[k + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

// ---------- asteroid: craters as a height field; colour and normal map from the same heights
export function asteroidCanvases(n = 512) {
  const H = new Float32Array(n * n);
  const rand = rng(42);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      H[j * n + i] = 0.15 * fbm(i / n * 8, j / n * 8, 0, 4, 5);   // (not perfectly tiling, small)
  for (let k = 0; k < 70; k++) {
    const cx = rand() * n, cy = rand() * n, r = 6 + Math.pow(rand(), 2) * 50;
    for (let dy = -r * 1.3; dy <= r * 1.3; dy++) {
      for (let dx = -r * 1.3; dx <= r * 1.3; dx++) {
        const d = Math.hypot(dx, dy) / r;
        if (d > 1.3) continue;
        const i = ((Math.floor(cx + dx) % n) + n) % n, j = ((Math.floor(cy + dy) % n) + n) % n;
        // bowl inside, raised rim around the edge
        const hgt = d < 1 ? -(1 - d * d) * 0.6 : 0.25 * (1 - (d - 1) / 0.3);
        H[j * n + i] += hgt * (r / 50);
      }
    }
  }
  const normal = heightToNormal(H, n, 6);

  const [c, g] = makeCanvas(n, n);
  const img = g.createImageData(n, n);
  for (let p = 0; p < n * n; p++) {
    const v = 0.55 + H[p] * 0.6 + (rand() - 0.5) * 0.08;
    img.data[p * 4] = Math.max(0, Math.min(255, 150 * v));
    img.data[p * 4 + 1] = Math.max(0, Math.min(255, 138 * v));
    img.data[p * 4 + 2] = Math.max(0, Math.min(255, 125 * v));
    img.data[p * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return { color: c, normal };
}

// ---------- ship hull: panels. One drawing gives colour, height (-> normal), roughness, emissive
export function hullCanvases(n = 512) {
  const [c, g] = makeCanvas(n, n);
  g.fillStyle = '#b8bcc4'; g.fillRect(0, 0, n, n);
  const rand = rng(3);
  // panels with slightly different greys
  for (let y = 0; y < n; y += 64)
    for (let x = 0; x < n; x += 128) {
      const k = 170 + Math.floor(rand() * 40);
      g.fillStyle = `rgb(${k},${k + 2},${k + 8})`;
      g.fillRect(x + 2, y + 2, 124, 60);
    }
  g.fillStyle = '#c0392b'; g.fillRect(0, 200, n, 24);   // red stripe
  g.fillStyle = '#1f3a93'; g.fillRect(0, 224, n, 10);

  // height: grooves between panels and some rivets
  const [hc, hg] = makeCanvas(n, n);
  hg.fillStyle = '#fff'; hg.fillRect(0, 0, n, n);
  hg.fillStyle = '#000';
  for (let y = 0; y < n; y += 64) hg.fillRect(0, y, n, 3);
  for (let y = 0; y < n; y += 64)
    for (let x = 0; x < n; x += 128) hg.fillRect(x, y, 3, 64);
  hg.fillStyle = '#888';
  for (let y = 8; y < n; y += 64)
    for (let x = 10; x < n; x += 20) hg.fillRect(x, y, 3, 3);
  const hd = hg.getImageData(0, 0, n, n).data;
  const H = new Float32Array(n * n);
  for (let p = 0; p < n * n; p++) H[p] = hd[p * 4] / 255;
  const normal = heightToNormal(H, n, 2.5);

  // roughness: panels shiny-ish, stripe rougher (green channel is what three.js reads)
  const [rc, rg] = makeCanvas(n, n);
  rg.fillStyle = 'rgb(90,90,90)'; rg.fillRect(0, 0, n, n);
  for (let y = 0; y < n; y += 64)
    for (let x = 0; x < n; x += 128) {
      const k = 60 + Math.floor(rand() * 70);
      rg.fillStyle = `rgb(${k},${k},${k})`; rg.fillRect(x + 2, y + 2, 124, 60);
    }
  rg.fillStyle = 'rgb(200,200,200)'; rg.fillRect(0, 200, n, 34);

  // emissive: black, with small cyan lights along the stripe
  const [ec, eg] = makeCanvas(n, n);
  eg.fillStyle = '#000'; eg.fillRect(0, 0, n, n);
  eg.fillStyle = '#4ff0ff';
  for (let x = 6; x < n; x += 32) eg.fillRect(x, 240, 12, 6);

  return { color: c, normal, rough: rc, emissive: ec };
}

// ---------- soft round spot with alpha (explosion flash)
export function glowCanvas(n = 128) {
  const [c, g] = makeCanvas(n, n);
  const gr = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.25, 'rgba(255,220,150,0.8)');
  gr.addColorStop(0.6, 'rgba(255,120,40,0.25)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, n, n);
  return c;
}
