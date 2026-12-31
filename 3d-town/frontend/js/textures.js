/**
 * High-craft procedural Canvas2D texture suite (512px painterly diffuse + bump/normal + sprites)
 * Inspired by cozy fairytale European village art — zero external image dependencies.
 */
import * as THREE from 'three';

function makeCanvas(w = 512, h = 512) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finalizeTexture(canvas, repeatX = 1, repeatY = 1, isColor = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Lush multi-tone sunlit meadow grass with painted blades & tiny wildflowers */
export function createGrassTexture(repeat = 8) {
  const c = makeCanvas(512, 512);
  const ctx = c.getContext('2d');
  const rng = seededRand(101);

  const bg = ctx.createLinearGradient(0, 0, 512, 512);
  bg.addColorStop(0, '#629c3f');
  bg.addColorStop(0.5, '#72ad48');
  bg.addColorStop(1, '#588f39');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 512);

  // Soft painterly sunlight mottling
  for (let i = 0; i < 95; i++) {
    const x = rng() * 512;
    const y = rng() * 512;
    const r = 20 + rng() * 62;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    if (rng() > 0.48) {
      g.addColorStop(0, 'rgba(155, 212, 86, 0.34)');
      g.addColorStop(1, 'rgba(155, 212, 86, 0)');
    } else {
      g.addColorStop(0, 'rgba(48, 92, 34, 0.28)');
      g.addColorStop(1, 'rgba(48, 92, 34, 0)');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Painted grass blade clusters
  for (let i = 0; i < 950; i++) {
    const x = rng() * 512;
    const y = rng() * 512;
    const len = 7 + rng() * 12;
    const lean = (rng() - 0.5) * 9;
    ctx.strokeStyle = rng() > 0.45 ? 'rgba(176, 224, 108, 0.42)' : 'rgba(46, 86, 30, 0.36)';
    ctx.lineWidth = 1.6 + rng() * 1.1;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + lean * 0.5, y - len * 0.6, x + lean, y - len);
    ctx.stroke();
  }

  // Subtle clover & daisy speckles
  for (let i = 0; i < 65; i++) {
    const x = rng() * 512;
    const y = rng() * 512;
    ctx.fillStyle = rng() > 0.35 ? 'rgba(255,250,230,0.62)' : 'rgba(255,214,92,0.58)';
    ctx.beginPath();
    ctx.arc(x, y, 1.8 + rng() * 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  return finalizeTexture(c, repeat, repeat);
}

/** Tactile cobblestone with matching bump map */
export function createCobbleSet(repeat = 6) {
  const c = makeCanvas(512, 512);
  const b = makeCanvas(512, 512);
  const ctx = c.getContext('2d');
  const bctx = b.getContext('2d');
  const rng = seededRand(202);

  // Warm earthy mortar with hint of moss
  ctx.fillStyle = '#5f564b';
  ctx.fillRect(0, 0, 512, 512);
  bctx.fillStyle = '#1d1d1d';
  bctx.fillRect(0, 0, 512, 512);

  const rows = 10;
  const cols = 8;
  const rh = 512 / rows;
  const cw = 512 / cols;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const jitterX = (rng() - 0.5) * 4;
      const jitterY = (rng() - 0.5) * 3;
      const x = col * cw + offset + 4 + jitterX;
      const y = r * rh + 4 + jitterY;
      const w = cw - 8;
      const h = rh - 8;
      const base = 178 + Math.floor((rng() - 0.5) * 36);
      const warm = Math.floor((rng() - 0.28) * 28);
      const cool = Math.floor((rng() - 0.5) * 14);

      const sg = ctx.createRadialGradient(x + w * 0.38, y + h * 0.32, 3, x + w * 0.5, y + h * 0.5, w * 0.72);
      sg.addColorStop(0, `rgb(${Math.min(255, base + warm + 18)}, ${Math.min(255, base + warm * 0.45 + 10)}, ${Math.min(255, base - 6 + cool)})`);
      sg.addColorStop(1, `rgb(${Math.max(85, base + warm - 34)}, ${Math.max(80, base + warm * 0.4 - 36)}, ${Math.max(70, base - 42 + cool)})`);

      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 12);
      ctx.fill();

      // Tiny moss tuft along occasional seam
      if (rng() > 0.82) {
        ctx.fillStyle = 'rgba(84, 128, 56, 0.55)';
        ctx.beginPath();
        ctx.arc(x + rng() * w, y + h + 1, 3 + rng() * 3, 0, Math.PI * 2);
        ctx.fill();
      }

      // Crisp specular highlight rim
      ctx.strokeStyle = 'rgba(255,248,232,0.28)';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Matching bump height stone
      const bg = bctx.createRadialGradient(x + w * 0.45, y + h * 0.42, 4, x + w * 0.5, y + h * 0.5, w * 0.65);
      bg.addColorStop(0, '#f2f2f2');
      bg.addColorStop(0.75, '#b8b8b8');
      bg.addColorStop(1, '#545454');
      bctx.fillStyle = bg;
      bctx.beginPath();
      bctx.roundRect(x, y, w, h, 12);
      bctx.fill();
    }
  }
  return {
    map: finalizeTexture(c, repeat, repeat, true),
    bumpMap: finalizeTexture(b, repeat, repeat, false),
  };
}

/** Rich scalloped roof shingles with bump map */
export function createRoofTileSet(baseHex = '#b84930', repeatX = 4, repeatY = 3) {
  const c = makeCanvas(512, 512);
  const b = makeCanvas(512, 512);
  const ctx = c.getContext('2d');
  const bctx = b.getContext('2d');
  const rng = seededRand(baseHex.charCodeAt(1) * 131 + baseHex.charCodeAt(2) * 17);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);
  bctx.fillStyle = '#333333';
  bctx.fillRect(0, 0, 512, 512);

  const rows = 10;
  const cols = 8;
  const rh = 512 / rows;
  const cw = 512 / cols;

  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * cw + off;
      const y = r * rh;
      const shade = (rng() - 0.5) * 0.24;

      ctx.fillStyle = baseHex;
      ctx.beginPath();
      ctx.roundRect(x + 2, y + 1, cw - 4, rh + 6, [3, 3, 18, 18]);
      ctx.fill();

      ctx.fillStyle = shade > 0 ? `rgba(255,235,195,${shade})` : `rgba(20,8,4,${-shade * 1.6})`;
      ctx.fill();

      // Sun top highlight & underside shadow line
      ctx.strokeStyle = 'rgba(255,240,215,0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + 6, y + 5);
      ctx.lineTo(x + cw - 6, y + 5);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(15,6,2,0.42)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(x + 2, y + 1, cw - 4, rh + 3, [3, 3, 18, 18]);
      ctx.stroke();

      // Occasional warm lichen spot
      if (rng() > 0.88) {
        ctx.fillStyle = 'rgba(130, 152, 72, 0.35)';
        ctx.beginPath();
        ctx.arc(x + cw * 0.5, y + rh * 0.65, 5 + rng() * 5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Bump gradient (sloped tile)
      const bg = bctx.createLinearGradient(0, y, 0, y + rh);
      bg.addColorStop(0, '#5a5a5a');
      bg.addColorStop(0.82, '#ececec');
      bg.addColorStop(1, '#262626');
      bctx.fillStyle = bg;
      bctx.beginPath();
      bctx.roundRect(x + 3, y + 2, cw - 6, rh + 1, [3, 3, 16, 16]);
      bctx.fill();
    }
  }
  return {
    map: finalizeTexture(c, repeatX, repeatY, true),
    bumpMap: finalizeTexture(b, repeatX, repeatY, false),
  };
}

export function createRoofTileTexture(baseHex = '#b85438', repeatX = 4, repeatY = 3) {
  return createRoofTileSet(baseHex, repeatX, repeatY).map;
}

/** Warm wood planks with knot details and bump map */
export function createWoodPlankSet(baseHex = '#8c6239', repeatX = 3, repeatY = 3) {
  const c = makeCanvas(512, 512);
  const b = makeCanvas(512, 512);
  const ctx = c.getContext('2d');
  const bctx = b.getContext('2d');
  const rng = seededRand(303 + baseHex.charCodeAt(2) * 31);

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);
  bctx.fillStyle = '#cfcfcf';
  bctx.fillRect(0, 0, 512, 512);

  const planks = 7;
  const ph = 512 / planks;
  for (let i = 0; i < planks; i++) {
    const y = i * ph;
    const tint = (rng() - 0.5) * 0.22;
    ctx.fillStyle = tint > 0 ? `rgba(255,232,192,${tint})` : `rgba(18,8,2,${-tint * 1.45})`;
    ctx.fillRect(0, y, 512, ph);

    // Subtle rich grain
    for (let g = 0; g < 12; g++) {
      ctx.strokeStyle = g % 3 === 0 ? 'rgba(255,220,170,0.09)' : 'rgba(28,14,4,0.16)';
      ctx.lineWidth = 1.2 + rng() * 1.2;
      const gy = y + 5 + rng() * (ph - 10);
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(170, gy + (rng() - 0.5) * 9, 340, gy + (rng() - 0.5) * 9, 512, gy);
      ctx.stroke();
    }
    // Wood knot
    if (rng() > 0.45) {
      const kx = 40 + rng() * 432;
      const ky = y + ph * (0.3 + rng() * 0.4);
      ctx.fillStyle = 'rgba(35,18,6,0.28)';
      ctx.beginPath();
      ctx.ellipse(kx, ky, 11, 5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Plank seam + bump groove
    ctx.fillStyle = 'rgba(18,9,4,0.48)';
    ctx.fillRect(0, y + ph - 3, 512, 3);
    bctx.fillStyle = '#222222';
    bctx.fillRect(0, y + ph - 4, 512, 4);

    // Staggered vertical joint + nail heads
    const jx = ((i * 157 + 72) % 440) + 36;
    ctx.fillRect(jx, y, 3, ph);
    bctx.fillRect(jx, y, 3, ph);
    ctx.fillStyle = 'rgba(40,30,22,0.5)';
    ctx.beginPath();
    ctx.arc(jx - 8, y + 14, 2.5, 0, Math.PI * 2);
    ctx.arc(jx - 8, y + ph - 14, 2.5, 0, Math.PI * 2);
    ctx.arc(jx + 11, y + 14, 2.5, 0, Math.PI * 2);
    ctx.arc(jx + 11, y + ph - 14, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  return {
    map: finalizeTexture(c, repeatX, repeatY, true),
    bumpMap: finalizeTexture(b, repeatX, repeatY, false),
  };
}

export function createWoodPlankTexture(baseHex = '#8c6239', repeatX = 3, repeatY = 3) {
  return createWoodPlankSet(baseHex, repeatX, repeatY).map;
}

/** Rustic stone masonry with matching bump map */
export function createStoneWallSet(baseHex = '#9e958a', repeatX = 2, repeatY = 2) {
  const c = makeCanvas(512, 512);
  const b = makeCanvas(512, 512);
  const ctx = c.getContext('2d');
  const bctx = b.getContext('2d');
  const rng = seededRand(404 + baseHex.charCodeAt(2) * 19);

  ctx.fillStyle = '#4e4841';
  ctx.fillRect(0, 0, 512, 512);
  bctx.fillStyle = '#181818';
  bctx.fillRect(0, 0, 512, 512);

  const rows = 8;
  const cols = 5;
  const rh = 512 / rows;
  const cw = 512 / cols;

  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * cw + off + 4;
      const y = r * rh + 4;
      const w = cw - 8;
      const h = rh - 8;
      ctx.fillStyle = baseHex;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 10);
      ctx.fill();

      const shade = (rng() - 0.5) * 0.34;
      ctx.fillStyle = shade > 0 ? `rgba(255,244,226,${shade})` : `rgba(18,14,10,${-shade * 1.3})`;
      ctx.fill();

      if (rng() > 0.78) {
        ctx.fillStyle = 'rgba(86, 124, 58, 0.32)';
        ctx.beginPath();
        ctx.arc(x + rng() * w, y + h - 3, 6 + rng() * 6, 0, Math.PI * 2);
        ctx.fill();
      }

      const bg = bctx.createRadialGradient(x + w * 0.4, y + h * 0.35, 3, x + w * 0.5, y + h * 0.5, w * 0.7);
      bg.addColorStop(0, '#f5f5f5');
      bg.addColorStop(1, '#5d5d5d');
      bctx.fillStyle = bg;
      bctx.beginPath();
      bctx.roundRect(x, y, w, h, 10);
      bctx.fill();
    }
  }
  return {
    map: finalizeTexture(c, repeatX, repeatY, true),
    bumpMap: finalizeTexture(b, repeatX, repeatY, false),
  };
}

export function createStoneWallTexture(baseHex = '#9b968e', repeatX = 2, repeatY = 2) {
  return createStoneWallSet(baseHex, repeatX, repeatY).map;
}

export function createPlasterTexture(baseHex = '#f4ead6', repeatX = 2, repeatY = 1) {
  const c = makeCanvas(512, 512);
  const ctx = c.getContext('2d');
  const rng = seededRand(505 + baseHex.charCodeAt(1));
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 180; i++) {
    const x = rng() * 512;
    const y = rng() * 512;
    const r = 16 + rng() * 44;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.09)' : 'rgba(92,70,48,0.05)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Subtle stucco grain
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(70,50,30,0.04)';
    ctx.fillRect(rng() * 512, rng() * 512, 2, 2);
  }
  return finalizeTexture(c, repeatX, repeatY);
}

/** Red-and-cream striped market awning texture */
export function createStripedAwningTexture(colorA = '#c94536', colorB = '#f7efe0') {
  const c = makeCanvas(256, 256);
  const ctx = c.getContext('2d');
  const stripes = 8;
  const sw = 256 / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? colorA : colorB;
    ctx.fillRect(i * sw, 0, sw + 1, 256);
  }
  return finalizeTexture(c, 1, 1);
}

export function createRugTexture(accent = '#c45b3e', secondary = '#e9d3a8') {
  const c = makeCanvas(512, 384);
  const ctx = c.getContext('2d');
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, 512, 384);

  // Outer ornamental borders
  ctx.strokeStyle = secondary;
  ctx.lineWidth = 18;
  ctx.strokeRect(26, 26, 460, 332);
  ctx.strokeStyle = 'rgba(40,18,12,0.45)';
  ctx.lineWidth = 6;
  ctx.strokeRect(48, 48, 416, 288);
  ctx.strokeStyle = secondary;
  ctx.lineWidth = 8;
  ctx.strokeRect(64, 64, 384, 256);

  // Inner diamond medallion
  ctx.fillStyle = 'rgba(255,244,216,0.28)';
  ctx.beginPath();
  ctx.moveTo(256, 92);
  ctx.lineTo(392, 192);
  ctx.lineTo(256, 292);
  ctx.lineTo(120, 192);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = secondary;
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(256, 192, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  return finalizeTexture(c, 1, 1);
}

/** Jewel-toned shimmering water diffuse + ripple bump map */
export function createWaterSet() {
  const c = makeCanvas(512, 512);
  const b = makeCanvas(512, 512);
  const ctx = c.getContext('2d');
  const bctx = b.getContext('2d');
  const rng = seededRand(707);

  const g = ctx.createLinearGradient(0, 0, 512, 512);
  g.addColorStop(0, '#1f8ea8');
  g.addColorStop(0.5, '#2db0cc');
  g.addColorStop(1, '#1a7c99');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, 512, 512);

  // Caustic web + sunlit ripples
  for (let i = 0; i < 110; i++) {
    const x = rng() * 512;
    const y = rng() * 512;
    const rx = 22 + rng() * 52;
    const ry = 10 + rng() * 20;
    const ang = rng() * 0.6;
    ctx.strokeStyle = rng() > 0.35 ? 'rgba(205, 250, 255, 0.34)' : 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 2.2 + rng() * 2.2;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, ang, 0, Math.PI * 2);
    ctx.stroke();

    bctx.strokeStyle = rng() > 0.5 ? '#d8d8d8' : '#3a3a3a';
    bctx.lineWidth = 4;
    bctx.beginPath();
    bctx.ellipse(x, y, rx, ry, ang, 0, Math.PI * 2);
    bctx.stroke();
  }
  return {
    map: finalizeTexture(c, 3, 3, true),
    bumpMap: finalizeTexture(b, 4, 4, false),
  };
}

export function createWaterTexture() {
  return createWaterSet().map;
}

/** Soft fluffy radial cloud puff sprite (transparent PNG-style canvas texture) */
export function createCloudTexture() {
  const c = makeCanvas(256, 256);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  const puffs = [
    [128, 128, 76, 'rgba(255,255,255,0.88)'],
    [82, 138, 56, 'rgba(245,250,255,0.78)'],
    [176, 140, 54, 'rgba(242,248,255,0.76)'],
    [118, 102, 52, 'rgba(255,255,255,0.92)'],
    [152, 110, 48, 'rgba(255,252,248,0.85)'],
  ];
  for (const [x, y, r, col] of puffs) {
    const g = ctx.createRadialGradient(x, y, 4, x, y, r);
    g.addColorStop(0, col);
    g.addColorStop(0.65, col.replace(/0\.\d+\)$/, '0.36)'));
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Soft glow ring sprite for door portal indicator & rain puddles */
export function createGlowTexture(innerColor = 'rgba(255,220,120,0.95)') {
  const c = makeCanvas(128, 128);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  g.addColorStop(0, innerColor);
  g.addColorStop(0.55, innerColor.replace(/0\.\d+\)$/, '0.32)'));
  g.addColorStop(1, 'rgba(255,220,120,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
