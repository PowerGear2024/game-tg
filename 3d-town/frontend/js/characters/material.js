/** One shared material for every character: vertex colours + texture array of fabric/hair/skin patterns, per-vertex roughness and kind. */
import * as THREE from 'three';
import { G } from '../lib/shared.js';
import { take } from '../perf/bake.js';

/** Texture layers. R = mix colour→colour2, G = shade (0.5 neutral), B = height for micro bump. */
export const LAYER = Object.fromEntries(['plain', 'fabric', 'knit', 'denim', 'stripes', 'check', 'dots', 'logo', 'strands', 'zip', 'rib', 'skin', 'freckles', 'straw', 'leather', 'fluff', 'stitch', 'curls', 'plaidfine', 'print'].map((n, i) => [n, i]));
const S = 128;

export function layers() {
  const n = Object.keys(LAYER).length, data = new Uint8Array(S * S * 4 * n);
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d', { willReadFrequently: true });
  let seed = 7; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const fill = (r, gg, b) => { g.fillStyle = `rgb(${r},${gg},${b})`; g.fillRect(0, 0, S, S); };
  const noise = (amp, sx = 1, sy = 1) => { const im = g.getImageData(0, 0, S, S), d = im.data; const N = []; for (let i = 0; i < S * S; i++) N.push(R() - 0.5);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const k = N[(Math.floor(y / sy) % S) * S + (Math.floor(x / sx) % S)] * amp, o = (y * S + x) * 4; d[o + 1] += k; d[o + 2] += k * 1.4; } g.putImageData(im, 0, 0); };
  const wrap = (fn) => { for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) { g.save(); g.translate(dx, dy); fn(); g.restore(); } };
  const draw = {
    plain() { fill(0, 128, 128); },
    fabric() { fill(0, 128, 128); for (let y = 0; y < S; y += 4) for (let x = 0; x < S; x += 4) { const k = (x / 4 + y / 4) % 2 ? 122 : 133; g.fillStyle = `rgb(0,${k},${k})`; g.fillRect(x, y, 4, 4); } noise(10); },
    knit() { fill(0, 112, 90); g.lineWidth = 5; g.lineCap = 'round'; for (let x = 0; x < S; x += 16) for (let y = -8; y < S + 8; y += 11) { g.strokeStyle = 'rgb(0,138,180)'; g.beginPath(); g.moveTo(x + 2, y); g.lineTo(x + 7, y + 8); g.stroke(); g.beginPath(); g.moveTo(x + 14, y); g.lineTo(x + 9, y + 8); g.stroke(); } },
    denim() { fill(0, 124, 128); g.lineWidth = 1.6; for (let k = -S; k < S * 2; k += 4) { g.strokeStyle = 'rgb(0,142,150)'; g.beginPath(); g.moveTo(k, 0); g.lineTo(k + S / 2, S); g.stroke(); } noise(26, 1, 3); },
    stripes() { fill(0, 128, 128); g.fillStyle = 'rgb(255,128,128)'; g.fillRect(0, 0, S, S / 2); noise(8); },
    check() { fill(0, 128, 128); g.fillStyle = 'rgba(255,128,128,.5)'; g.fillRect(0, 0, S / 2, S); g.fillRect(0, 0, S, S / 2); g.fillStyle = 'rgba(255,140,128,.35)'; g.fillRect(S * 0.72, 0, 5, S); g.fillRect(0, S * 0.72, S, 5); noise(8); },
    dots() { fill(0, 128, 128); g.fillStyle = 'rgb(255,130,128)'; for (const [x, y] of [[32, 32], [96, 96]]) { g.beginPath(); g.arc(x, y, 15, 0, 7); g.fill(); } },
    logo() { fill(0, 128, 128); g.strokeStyle = g.fillStyle = 'rgb(255,128,128)'; g.lineWidth = 7; g.lineJoin = 'round';
      const P = [[24, 26], [44, 44], [64, 38], [84, 44], [104, 26], [100, 72], [64, 108], [28, 72]]; g.beginPath(); P.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.closePath(); g.stroke();
      g.beginPath(); g.moveTo(40, 62); g.lineTo(56, 70); g.moveTo(88, 62); g.lineTo(72, 70); g.stroke(); g.beginPath(); g.moveTo(54, 86); g.lineTo(64, 96); g.lineTo(74, 86); g.stroke(); },
    strands() { fill(0, 126, 128); for (let k = 0; k < 90; k++) { const x = R() * S, w = 1 + R() * 5, l = R() > 0.5; g.strokeStyle = l ? `rgba(0,${165 + R() * 45},200,.5)` : `rgba(0,${50 + R() * 40},60,.5)`; g.lineWidth = w; wrap(() => { g.beginPath(); g.moveTo(x, -4); g.bezierCurveTo(x + 6, S * 0.3, x - 6, S * 0.7, x, S + 4); g.stroke(); }); } },
    zip() { fill(0, 90, 60); g.fillStyle = 'rgb(0,175,220)'; for (let y = 0; y < S; y += 16) { g.fillRect(34, y, 34, 9); g.fillRect(60, y + 8, 34, 9); } },
    rib() { for (let x = 0; x < S; x++) { const k = 128 + Math.sin((x / S) * Math.PI * 16) * 30; g.fillStyle = `rgb(0,${k},${k + 20})`; g.fillRect(x, 0, 1, S); } },
    skin() { fill(0, 128, 128); noise(5); },
    freckles() { fill(0, 128, 128); g.fillStyle = 'rgba(190,122,128,.75)'; for (let k = 0; k < 46; k++) { const side = k % 2 ? 1 : -1, x = S / 2 + side * (12 + Math.abs(R() + R() - 0.6) * 20), y = 64 + (R() + R() - 1) * 13; g.beginPath(); g.arc(x, y, 0.8 + R() * 0.8, 0, 7); g.fill(); } },
    straw() { fill(0, 118, 120); for (let y = 0; y < S; y += 8) for (let x = 0; x < S; x += 16) { const o = (y / 8) % 2 ? 8 : 0; g.fillStyle = `rgb(0,${132 + R() * 18},170)`; g.beginPath(); g.ellipse(x + o, y + 4, 7.5, 3, 0, 0, 7); g.fill(); } },
    leather() { fill(0, 128, 128); for (let k = 0; k < 260; k++) { g.fillStyle = `rgba(0,${R() > 0.5 ? 150 : 106},${R() > 0.5 ? 150 : 100},.3)`; const x = R() * S, y = R() * S, r = 2 + R() * 4; wrap(() => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }); } },
    fluff() { fill(0, 120, 110); for (let k = 0; k < 500; k++) { const x = R() * S, y = R() * S, a = R() * 6.3; g.strokeStyle = `rgba(0,${120 + R() * 60},${120 + R() * 110},.7)`; g.lineWidth = 2; wrap(() => { g.beginPath(); g.arc(x, y, 5, a, a + 2); g.stroke(); }); } },
    stitch() { fill(0, 126, 128); noise(18, 1, 3); g.strokeStyle = 'rgb(255,150,170)'; g.setLineDash([11, 5.2857]); g.lineWidth = 5; g.beginPath(); g.moveTo(S / 2, 0); g.lineTo(S / 2, S); g.stroke(); g.setLineDash([]); },
    curls() { fill(0, 104, 90); g.lineWidth = 5; for (let k = 0; k < 120; k++) { const x = R() * S, y = R() * S, a = R() * 6.3, r = 5 + R() * 6; g.strokeStyle = `rgba(0,${120 + R() * 60},${130 + R() * 90},.8)`; wrap(() => { g.beginPath(); g.arc(x, y, r, a, a + 3.6); g.stroke(); }); } },
    plaidfine() { fill(0, 128, 128); g.fillStyle = 'rgba(255,128,128,.8)'; for (let k = 0; k < 4; k++) { g.fillRect(k * 32, 0, 3, S); g.fillRect(0, k * 32, S, 3); } noise(6); },
    print() { fill(0, 128, 128); for (let k = 0; k < 9; k++) { const x = (k % 3) * 43 + 20 + R() * 8, y = Math.floor(k / 3) * 43 + 20 + R() * 8; g.fillStyle = 'rgb(255,128,128)'; for (let a = 0; a < 5; a++) { g.beginPath(); g.arc(x + Math.cos(a * 1.257) * 6, y + Math.sin(a * 1.257) * 6, 4.6, 0, 7); g.fill(); } g.fillStyle = 'rgb(90,160,128)'; g.beginPath(); g.arc(x, y, 3.4, 0, 7); g.fill(); } },
  };
  for (const [name, i] of Object.entries(LAYER)) { g.setLineDash([]); draw[name](); data.set(g.getImageData(0, 0, S, S).data, i * S * S * 4); }
  const t = new THREE.DataArrayTexture(data, S, S, n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

let shared = null;
export function characterMaterial() {
  if (shared) return shared;
  const tex = { value: take('characters/material.js', 'layers') || layers() };
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTex = tex; sh.uniforms.uNight = G.night;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aCol; attribute vec4 aCol2; attribute vec4 aMat;
        varying vec3 vC1; varying vec3 vC2; varying vec2 vTuv; varying vec2 vRs; flat varying vec2 vLk;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vC1 = pow(aCol.rgb, vec3(2.2)); vC2 = pow(aCol2.rgb, vec3(2.2)); vTuv = uv; vRs = vec2(aMat.x/255.0, aMat.w/204.0); vLk = aMat.yz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        precision highp sampler2DArray; uniform sampler2DArray uTex; uniform float uNight;
        varying vec3 vC1; varying vec3 vC2; varying vec2 vTuv; varying vec2 vRs; flat varying vec2 vLk; vec3 cTx; float cKind;`)
      .replace('#include <color_fragment>', `
        cTx = texture(uTex, vec3(vTuv, floor(vLk.x+0.5))).rgb; cKind = floor(vLk.y+0.5);
        diffuseColor.rgb = mix(vC1, vC2, cTx.r) * (0.45 + 1.1*cTx.g) * vRs.y * vRs.y * (gl_FrontFacing ? 1.0 : 0.5);`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(vRs.x, 0.04, 1.0);`)
      .replace('#include <metalnessmap_fragment>', `float metalnessFactor = cKind == 5.0 ? 0.65 : 0.0;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { float h = cTx.b; vec3 sx = dFdx(vViewPosition), sy = dFdy(vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1) * faceDirection;
          float fade = smoothstep(0.004, 0.0008, length(sx)+length(sy)) * (cKind == 2.0 ? 0.0011 : 0.0007);
          vec3 gr = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2); normal = normalize(abs(det) * normal + gr * fade); }
        { vec3 vd = normalize(vViewPosition); float ndv = clamp(dot(normal, vd), 0.0, 1.0); float fr = 1.0 - ndv; fr *= fr;
          if (cKind == 1.0) diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.18, 0.86, 0.80), fr * 0.9);
          else if (cKind == 2.0) { vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
            float b = dot(normal, normalize(vd * 0.75 + up)) + (cTx.g - 0.5) * 0.35; float ring = smoothstep(0.80, 0.93, b) * smoothstep(1.06, 0.95, b) * (1.0 - smoothstep(0.6, 0.95, vRs.x));
            diffuseColor.rgb = diffuseColor.rgb * (1.0 + ring * 1.1) + ring * vec3(0.028, 0.022, 0.018); }
          else if (cKind == 0.0 || cKind == 7.0) { diffuseColor.rgb *= 1.0 + fr * 0.45; diffuseColor.rgb += fr * vec3(0.05, 0.06, 0.085) * (1.0 - smoothstep(0.03, 0.2, dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)))); } } // dark cloth keeps a readable edge
`)
      .replace('#include <emissivemap_fragment>', `if (cKind == 6.0) totalEmissiveRadiance += diffuseColor.rgb * 0.85; else if (cKind == 1.0) totalEmissiveRadiance += diffuseColor.rgb * vec3(0.085, 0.05, 0.035) * (1.0 - 0.85 * uNight); else if (cKind == 3.0) totalEmissiveRadiance += diffuseColor.rgb * 0.10;`);
  };
  m.customProgramCacheKey = () => 'chr4';
  shared = m;
  return m;
}
