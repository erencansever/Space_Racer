# CS405 Project 2 – Space Racer

GitHub: https://github.com/erencansever/Space_Racer  *(private repo)*

Fly the ship to the planet, shoot asteroids with the laser, and arrive with at least one of your 3 lives left.

## How to run

The project uses the bundled three.js r187 files in `vendor/` (same as the Week 9 code), so no npm install is needed.
ES modules do not load from `file://`, so start a local server in this folder:

```
cd CS405_P2
python3 -m http.server 8000
```

Then open **http://localhost:8000** in a current Chrome or Edge (WebGPU).

## Controls

| Key | Action |
|---|---|
| Enter | start (press again during the intro to skip it) |
| Arrow keys | steer left / right / up / down |
| W / S | faster / slower (50 – 120 m/s, the ship never stops) |
| Space | fire laser (hold for auto fire, 5 shots/s) |
| C | switch camera: chase / cockpit |
| P | pause |
| G | God mode: free camera (drag mouse to look, W A S D move, Q / E down / up, Shift fast). G again flies back and resumes |
| R | restart |

## Files

- `js/main.js` – renderer, scene, planet, sky, post-processing, game states, input, main loop
- `js/textures.js` – all textures, drawn on canvases at startup (sky, planet, asteroid, hull)
- `js/ship.js` – ship scene graph and its animation
- `js/asteroids.js` – instanced asteroid field and the collision tests
- `js/effects.js` – laser bolts and explosions
- `js/cameras.js` – all cameras (intro, chase, cockpit, God mode)
- `js/bezier.js` – cubic Bezier (de Casteljau) and its derivative

## Technique table

| ID | Technique | Where in the code | Where in the game |
|---|---|---|---|
| G1 | ship + controls, speed between min and max | `main.js` `updateShip()` | arrows steer, W/S change speed, ship banks when steering |
| G2 | target planet, win sphere 1.5 × radius | `main.js` (planet, `updateGame()` win check) | planet visible from the start, grows; a full run is ~65 s at max speed, ~155 s at min |
| G3 | 60 asteroids, varied scale/shape/rotation/colour, tumbling, half of them drifting | `asteroids.js` `resetAsteroids()`, `updateAsteroids()` | whole route |
| G4 | laser with fire rate limit, explosion feedback, +1 point | `effects.js` `fireLaser()`, `updateLasers()`; `main.js` `updateGame()` | Space |
| G5 | 3 lives, 2 s invulnerability with blinking | `main.js` `hitShip()`, `updateGame()` | hitting an asteroid (also red screen flash) |
| G6/G7 | score, HUD (lives, score, distance, speed, time) | `main.js` `updateHUD()`, `index.html` `#hud` | top left |
| G8 | start, playing, paused, God mode, game over, win, restart | `main.js` `setState()`, keydown handler, `restart()` | Enter / P / G / R |
| – | collision tests: sphere–sphere for ship, segment–sphere (ray–sphere) for bolts, all motion × dt | `asteroids.js` `spheresTouch()`, `segmentHitsSphere()` | |
| T1 | UV-mapped textures, sRGB for colour maps, linear for data maps | `textures.js` `colorTex()` / `dataTex()`; used in `ship.js`, `asteroids.js` | ship hull panels, asteroid rock |
| T2 | planet: equirectangular texture, spherical UVs from object-space position in TSL, seam fix with derivatives of the shifted u | `main.js` `sphUV()`, `wrapped()`, planet material `colorNode` | planet (rotates, texture stays fixed on it, no seam line) |
| T3 | sky sphere with stars + nebula, centred on the camera, no depth write | `textures.js` `skyCanvas()`; `main.js` sky mesh | background |
| T4 | normal maps (craters on asteroids, panel grooves on the hull) made from height fields | `textures.js` `heightToNormal()`, `asteroidCanvases()`, `hullCanvases()` | asteroid craters, hull panel lines |
| T5 | mipmaps + trilinear filtering + anisotropy | `textures.js` `setupTex()` | asteroids and planet seen from far away |
| T6 | non-colour textures: emissive map (cyan lights on hull), roughness map (hull), alpha texture (explosion flash) | `textures.js` `hullCanvases()`, `glowCanvas()`; `ship.js`; `effects.js` `makeExplosions()` | hull stripe lights, explosions |
| S1 | scene graph root → bank → hull → wing → engine → flame (5 levels), animated flames + banking | `ship.js` `makeShip()`, `animateShip()` | ship |
| S2a | intro fly-in: 2 Bezier segments, C1 at the joint, ends behind the ship | `cameras.js` `startIntro()`, `updateIntro()` | after pressing Enter |
| S2b | chase camera: position and look-at follow short Bezier curves rebuilt every 0.25 s with P1 = P0 + v·T/3 | `cameras.js` `updateChase()` | normal gameplay (camera lags when steering) |
| S2c | cockpit view (C), transition on a Bezier in the ship's frame | `cameras.js` `toggleView()`, `updateSwitch()`, `updateCockpit()` | key C |
| S3 | star = directional light, PBR metallic-roughness materials, day/night boundary on the planet | `main.js` (lights), all `MeshStandardNodeMaterial`s | planet half lit; star glow in the sky in the same direction |
| S4 | God mode: game clock stops (dt = 0), rendering continues, free camera, Bezier flight back | `cameras.js` `startFree()`, `updateFree()`, `startReturn()`, `updateReturn()`; `main.js` loop | key G |

### Further techniques (3.3)

| Technique | Where in the code | Where in the game |
|---|---|---|
| Instancing | `asteroids.js` `makeAsteroids()` (one `InstancedMesh`, per-instance matrix + per-instance colour attribute); explosion fragments in `effects.js` | asteroid field = 1 draw call |
| Multi-pass post-processing | `main.js` (`RenderPipeline`: scene pass → bloom → vignette + red hit flash) | glow on lasers, flames, stars; red flash when hit |
| Environment mapping | `main.js` `envTex`, `ship.js` (`envMap` on hull and cockpit glass) | the cockpit glass and hull reflect the nebula (best seen in cockpit view or God mode) |
| Particle effects | `effects.js` `explode()`, `updateExplosions()` | explosions: rock fragments + flash sprite |

### Scale and depth

Units are metres. near = 0.5, far = 20000. The planet is 8600 m away (radius 600), the sky sphere has radius 15000, follows the camera and is drawn without depth writes, so it never covers anything.

## Assets

All textures are generated in code (`textures.js`), no image files are used.
three.js r187 – MIT licence (`vendor/LICENSE-three.txt`), including the BloomNode add-on.

## Reused code

- `sphUV()` and `wrapped()` (seam fix) from the Week 9 race game / Lab 7
- the free camera (yaw/pitch, WASD/QE/Shift, mouse drag) is adapted from the Week 9 `CameraRig` free camera
- the `colourTexture` idea (sRGB + anisotropy), bloom + vignette pipeline, sky sphere following the camera from the Week 9 race game
- pausing with game dt = 0 while still rendering, as in the Week 9 game loop
