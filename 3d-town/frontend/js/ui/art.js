/** Generated vector art shared by the windows: roof eaves, awnings, snow, splash village. */
const mix = (hex, k) => { // k<0 darker, k>0 lighter
  const n = parseInt(hex.slice(1), 16);
  const f = (v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
};
const uri = (w, h, body) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`)}")`;

/** Fish-scale roof tiles, five to a repeat, each a slightly different firing of the same clay. */
function eave(color) {
  const T = 26, N = 5, W = T * N, sh = [0, -0.1, 0.07, -0.05, 0.12, -0.13, 0.03, -0.08, 0.09, -0.02];
  let out = '';
  const row = (y, off, a) => {
    for (let i = -1; i <= N; i++) {
      const x = i * T + off, c = mix(color, sh[(((i + N) % N) + a) % 10]);
      out += `<path d="M${x} ${y - 14}V${y + 5}a${T / 2} 11 0 0 0 ${T} 0V${y - 14}z" fill="${c}" stroke="${mix(color, -0.48)}" stroke-width="1.500"/>`
        + `<path d="M${x + 3.500} ${y + 5.500}a${T / 2 - 3.500} 7.500 0 0 0 ${T - 7} 0" fill="none" stroke="${mix(color, 0.3)}" stroke-opacity=".55" stroke-width="1.600" stroke-linecap="round"/>`;
    }
  };
  row(24, 0, 0); row(11, -T / 2, 4);
  out += `<rect width="${W}" height="6" fill="${mix(color, -0.42)}"/><rect width="${W}" height="2.500" fill="${mix(color, -0.15)}"/>`;
  return uri(W, 42, out);
}
function awning(a, b) {
  const s = (x, c) => `<path d="M${x} 0h24v30a12 10 0 0 1-24 0z" fill="${c}"/><path d="M${x} 28v2a12 10 0 0 0 24 0v-2a12 10 0 0 1-24 0z" fill="#000" fill-opacity=".14"/>`;
  return uri(48, 42, `${s(0, a)}${s(24, b)}<rect width="48" height="5" fill="#5b3419"/><rect y="5" width="48" height="5" fill="#000" fill-opacity=".16"/>`);
}
const snow = uri(150, 26, '<path d="M0 0h150v9c-6 6-13 5-18 1-6 7-15 8-21 1-5 9-17 10-24 1-6 6-15 7-21 0-6 10-20 9-25 0-6 6-14 6-19 1-7 6-16 5-22-3z" fill="#f4faff"/><path d="M0 9c6 8 15 9 22 3 5 5 13 5 19-1 5 9 19 10 25 0 6 7 15 6 21 0 7 9 19 8 24-1 6 7 15 6 21-1 5 4 12 5 18-1" fill="none" stroke="#b9d6ea" stroke-width="1.500"/>');
const grain = uri(180, 60, '<g fill="none" stroke="#000" stroke-opacity=".13" stroke-width="1.200"><path d="M0 9c40-5 70 6 110 0s50-2 70 0M0 24c30 6 60-6 95 0s60 4 85 0M0 39c50-7 80 5 120 0s40-3 60 0M0 52c40 4 90-4 180 0"/><path d="M60 24c8-7 22-7 30 0-8 7-22 7-30 0z"/></g>');

// the wardrobe room: an attic wall with a round-topped window behind the mirror stand
const boards = Array.from({ length: 13 }, (_, i) => `<path d="M${i * 50} 0h50v620h-50z" fill="${['#6f4630', '#74492f', '#6a422c'][i % 3]}"/><path d="M${i * 50} 0v620" stroke="#523120" stroke-width="2"/>`).join('');
const fitting = uri(600, 620, `${boards}<path d="M0 520h600v100H0z" fill="#8f5f3a"/><path d="M0 520h600v9H0z" fill="#4c2c1b"/><path d="M0 552h600M0 584h600" stroke="#784d2f" stroke-width="2"/><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6fb4dc"/><stop offset="1" stop-color="#cfe9ee"/></linearGradient><clipPath id="c"><path d="M165 430V205a135 135 0 0 1 270 0v225z"/></clipPath></defs><g clip-path="url(#c)"><path d="M160 60h290v380H160z" fill="url(#s)"/><g fill="#fff" opacity=".85"><circle cx="222" cy="176" r="15"/><circle cx="242" cy="168" r="20"/><circle cx="264" cy="178" r="14"/><circle cx="352" cy="130" r="13"/><circle cx="370" cy="125" r="17"/><circle cx="389" cy="133" r="12"/></g><path d="M160 350q70-50 150-22t140-24v140H160z" fill="#8dbb63"/><path d="M160 384q90-38 170-14t120-10v90H160z" fill="#6fa14d"/><g transform="translate(188 318)"><path d="M0 22h40v28H0z" fill="#f3e0ba"/><path d="M-7 24L8 2h24l15 22z" fill="#c9472f"/></g><g transform="translate(372 330)"><path d="M0 18h32v24H0z" fill="#f3e0ba"/><path d="M-6 20L6 2h20l12 18z" fill="#41709c"/></g></g><path d="M165 430V205a135 135 0 0 1 270 0v225z" fill="none" stroke="#3f2415" stroke-width="22"/><path d="M165 430V205a135 135 0 0 1 270 0v225z" fill="none" stroke="#9a6a40" stroke-width="13"/><path d="M138 424h324v20H138z" fill="#9a6a40" stroke="#3f2415" stroke-width="4"/>`);

export function mountArt(root = document.documentElement) {
  const s = root.style;
  s.setProperty('--eave-red', eave('#c9472f')); s.setProperty('--eave-blue', eave('#41709c')); s.setProperty('--eave-green', eave('#5c8f3a')); s.setProperty('--eave-ochre', eave('#c98a2b'));
  s.setProperty('--awning', awning('#d9432f', '#fff3dc')); s.setProperty('--snowcap', snow); s.setProperty('--grain', grain); s.setProperty('--fitting', fitting);
}

/** Splash: a row of half-timbered houses; every window is a piece of the progress bar. */
const HOUSES = [ // x, w, wallH, roofH, wall, roof, crossTimber
  [4, 74, 62, 46, '#e8d2a6', '#b8402c', 1], [84, 58, 96, 40, '#d9c4a0', '#41658c', 0], [148, 88, 70, 58, '#f0dcb4', '#c9472f', 1], [242, 50, 118, 44, '#c9b38e', '#7c4a35', 2], [298, 84, 66, 50, '#ead6ac', '#3f6a94', 1],
];
export function splashArt() {
  const G = 214; let o = '', n = 0;
  const win = (x, y, w, h) => `<g class="sw" style="--i:${n++}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.500" fill="#2b2f45"/><rect class="lit" x="${x}" y="${y}" width="${w}" height="${h}" rx="1.500" fill="#ffc64a"/><path d="M${x + w / 2} ${y}v${h}M${x} ${y + h * 0.45}h${w}" stroke="#4a2a15" stroke-width="2"/><rect x="${x - 1}" y="${y - 1}" width="${w + 2}" height="${h + 2}" rx="2" fill="none" stroke="#4a2a15" stroke-width="2.500"/></g>`;
  for (const [x, w, wh, rh, wall, roof, t] of HOUSES) {
    const y = G - wh, cx = x + w / 2, beam = 'stroke="#5b3419" stroke-width="4" stroke-linecap="square" fill="none"';
    if (t === 2) o += `<rect x="${x}" y="${y}" width="${w}" height="${wh}" fill="${wall}"/><path d="M${x} ${y + 40}h${w}M${x} ${y + 78}h${w}" stroke="#a48e68" stroke-width="3"/><path d="M${x - 5} ${y}L${cx} ${y - rh}L${x + w + 5} ${y}z" fill="${roof}"/><circle cx="${cx}" cy="${y + 19}" r="11" fill="#f7ecd0" stroke="#5b3419" stroke-width="3"/><path d="M${cx} ${y + 13}v6l4 3" stroke="#5b3419" stroke-width="2.200" fill="none"/>` + win(cx - 7, y + 48, 14, 20) + `<path d="M${cx - 9} ${G}v-22a9 9 0 0 1 18 0v22z" fill="#5b3419"/>`;
    else {
      o += `<rect x="${x + w * 0.72}" y="${y - rh - 6}" width="11" height="34" fill="#8f7f73"/><rect x="${x + w * 0.72 - 2}" y="${y - rh - 9}" width="15" height="5" fill="#6d6058"/>`;
      o += `<rect x="${x}" y="${y}" width="${w}" height="${wh}" fill="${wall}"/><path d="M${x + 2} ${y}v${wh}M${x + w - 2} ${y}v${wh}M${x} ${y + 3}h${w}${wh > 80 ? `M${x} ${y + 48}h${w}` : ''}" ${beam}/>`;
      if (t) o += `<path d="M${x + 3} ${y + 26}L${x + 19} ${y + 4}M${x + w - 3} ${y + 26}L${x + w - 19} ${y + 4}" ${beam}/>`;
      const X = (k, yy) => cx + (w / 2 + 8) * k * ((yy - (y - rh)) / rh);
      let tiles = ''; for (let r = 1; r < rh / 9; r++) { const yy = y - rh + r * 9 + 4; if (yy < y + 1) for (let q = X(-1, yy) + (r % 2) * 5; q < X(1, yy) - 6; q += 10) tiles += `M${q.toFixed(1)} ${yy}a5 4 0 0 0 10 0`; }
      o += `<path d="M${x - 8} ${y + 4}L${cx} ${y - rh}L${x + w + 8} ${y + 4}z" fill="${roof}" stroke="${mix(roof, -0.35)}" stroke-width="3" stroke-linejoin="round"/><path d="${tiles}" fill="none" stroke="${mix(roof, -0.3)}" stroke-width="1.500"/>`;
      if (wh > 80) o += win(x + 12, y + 14, 12, 20) + win(x + w - 24, y + 14, 12, 20) + win(x + 11, y + 60, 14, 18) + `<path d="M${x + w - 28} ${G}v-26a9 9 0 0 1 18 0v26z" fill="#6b3a1c"/>`;
      else o += win(cx - 6, y - rh * 0.42, 12, 13) + win(x + 11, y + 28, 15, 18) + win(x + w - 26, y + 28, 15, 18) + `<path d="M${cx - 9} ${G}v-27a9 9 0 0 1 18 0v27z" fill="#6b3a1c"/><circle cx="${cx + 5}" cy="${G - 13}" r="1.500" fill="#ffc64a"/>`;
    }
  }
  const lamp = (x) => `<path d="M${x} ${G + 8}v-44" stroke="#22283a" stroke-width="3"/><path d="M${x - 5} ${G - 48}h10l-2 13h-6z" fill="#ffcf5e"/><path d="M${x - 7} ${G - 48}h14l-7-6z" fill="#22283a"/>`;
  const tree = (x, r) => `<path d="M${x} ${G + 6}v-${r + 8}" stroke="#3d2a1c" stroke-width="5"/><circle cx="${x}" cy="${G - r - 6}" r="${r}" fill="#2f5a3c"/><circle cx="${x - r * 0.35}" cy="${G - r * 1.3 - 6}" r="${r * 0.6}" fill="#3f7348"/>`;
  return { windows: n, svg: `<svg viewBox="-10 60 406 200" preserveAspectRatio="xMidYMax meet" aria-hidden="true">${tree(80, 15)}${tree(388, 17)}${tree(-4, 14)}${o}<path d="M-400 ${G}h1200v80h-1200z" fill="#5a5560"/><path d="M-400 ${G}h1200v5h-1200z" fill="#7d7580"/><g fill="none" stroke="#47424d" stroke-width="2">${Array.from({ length: 60 }, (_, i) => `<path d="M${-396 + i * 20 + (i % 3) * 3} ${G + 12 + (i % 2) * 9}a9 4 0 0 1 14 0"/>`).join('')}</g>${lamp(143)}${lamp(293)}</svg>` };
}
