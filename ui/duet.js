// The look of WitMesh ("two voices, one thread"): the agent's face with its states, the braid of the two voices, and
// the colour themes. A theme is thirteen values (duet.css); everything else is worked out from them.
//  · the user's voice is the light strand (--you), the agent's is the theme's colour (--co);
//  · amber always means "waiting for you", red always means "stop";
//  · the face is the agent's colour; its eyes and the ring around it say what it is doing.
import { h, applyPrefs } from './ui.js';

export const THEMES = [['coral', 'קורל', 'Coral'], ['sea', 'ים', 'Sea'], ['lilac', 'לילך', 'Lilac'], ['sage', 'מרווה', 'Sage'], ['graphite', 'גרפיט', 'Graphite'], ['morning', 'בוקר', 'Morning'], ['coral-light', 'קורל בהיר', 'Light coral']];
const LIGHT = new Set(['morning', 'coral-light']);
/** The chosen theme, on this device. (An older "light" setting becomes the light coral theme.) */
export const themeNow = () => { const t = localStorage.wmTheme || (localStorage.cbTheme === 'light' ? 'coral-light' : 'coral'); return THEMES.some((x) => x[0] === t) ? t : 'coral'; };
export const applyTheme = applyPrefs;
export function setTheme(t) { localStorage.wmTheme = t; applyTheme(); }

// ---- the face ----------------------------------------------------------------------------------------------------------------------------
const BODY = 'M60 16C93.4 16 104 26.6 104 60C104 93.4 93.4 104 60 104C26.6 104 16 93.4 16 60C16 26.6 26.6 16 60 16Z';
const R1 = 'M60 10C98 10 110 22 110 60C110 98 98 110 60 110C22 110 10 98 10 60C10 22 22 10 60 10Z', R2 = 'M60 2.5C103.7 2.5 117.5 16.3 117.5 60C117.5 103.7 103.7 117.5 60 117.5C16.3 117.5 2.5 103.7 2.5 60C2.5 16.3 16.3 2.5 60 2.5Z', R0 = 'M60 8C99.5 8 112 20.5 112 60C112 99.5 99.5 112 60 112C20.5 112 8 99.5 8 60C8 20.5 20.5 8 60 8Z';
const EYES = {
  idle: '<g class="ey wink"><rect x="52.2" y="46.5" width="7.5" height="17" rx="3.8" transform="rotate(-21 56 55)"/><rect x="72.2" y="42.5" width="9.5" height="23" rx="4.8" transform="rotate(-21 77 54)"/></g>',
  listen: '<g class="ey"><rect x="45.8" y="44" width="10.5" height="22" rx="5.2" transform="rotate(-8 51 55)"/><rect x="68" y="41" width="12" height="26" rx="6" transform="rotate(-8 74 54)"/></g>',
  think: '<g class="ey"><rect x="57.2" y="39" width="7.5" height="13" rx="3.8" transform="rotate(-30 61 45.5)"/><rect x="75" y="36" width="9" height="16" rx="4.5" transform="rotate(-30 79.5 44)"/></g>',
  speak: '<g class="ey talk"><path class="eo" d="M41.5 62.5C41.5 47.9 56.5 47.9 56.5 62.5Q49 59.2 41.5 62.5Z" transform="rotate(-6 49 57)"/><path class="eo" d="M65.2 62C65.2 44.7 82.8 44.7 82.8 62Q74 58.1 65.2 62Z" transform="rotate(-6 74 55.5)"/></g>',
  wait: '<g class="ey"><rect x="42.2" y="47.8" width="11.5" height="20.5" rx="5.8"/><rect x="66" y="44.8" width="12" height="23.5" rx="6"/></g>',
  muted: '<g class="ey"><path class="el" d="M41 57Q48.5 62.5 56 57"/><path class="el" d="M66 56Q74.5 61.5 83 56"/></g>',
};
EYES.hear = EYES.listen; EYES.work = EYES.think;
const RING = {
  idle: '',
  listen: `<g class="rg in slow ry"><path d="${R1}" stroke-width="2.4" opacity=".9"/></g>`,
  hear: `<g class="rg in ry"><path d="${R1}" stroke-width="2.8" opacity=".96"/><path d="${R2}" stroke-width="1.5" opacity=".42"/></g>`,
  think: `<g class="ra"><path d="${R0}" stroke-opacity=".22" stroke-width="3"/><path class="orbit" d="${R0}" pathLength="100" stroke-width="3.6" stroke-linecap="round" stroke-dasharray="22 78" stroke-dashoffset="-6"/></g>`,
  speak: `<g class="rg out ra"><path d="${R1}" stroke-width="3" opacity=".96"/><path d="${R2}" stroke-width="1.8" opacity=".45"/></g>`,
  wait: `<g class="rw"><path d="${R1}" stroke-width="3.4"/><path class="rg out slow" d="${R2}" stroke-width="1.6" opacity=".5"/></g>`,
  muted: '',
};
RING.work = RING.think;
let shadeN = 0;
/**
 * The agent's face. state: idle | listen | hear | think | work | speak | wait | muted. size in px.
 * badge: a number shown on the amber mark of a waiting face (how many questions wait).
 */
export function face(state = 'idle', size = 40, { title, badge } = {}) {
  const st = EYES[state] ? state : 'idle', id = 'fs' + (++shadeN).toString(36);
  const body = `<path class="fb" d="${BODY}"/><path d="${BODY}" fill="url(#${id})"/><path class="fe" d="M60 16.6C93 16.6 103.4 27 103.4 60C103.4 93 93 103.4 60 103.4C27 103.4 16.6 93 16.6 60C16.6 27 27 16.6 60 16.6Z"/>${EYES[st]}`;
  const mark = st === 'wait' ? `<path class="bq" d="M22 8C32.6 8 36 11.4 36 22C36 32.6 32.6 36 22 36C11.4 36 8 32.6 8 22C8 11.4 11.4 8 22 8Z"/><text class="bqt" x="22" y="29.5" text-anchor="middle" direction="ltr">${badge > 1 ? Math.min(9, badge) : '?'}</text>`
    : st === 'muted' ? '<path class="bm" d="M22 84C32.6 84 36 87.4 36 98C36 108.6 32.6 112 22 112C11.4 112 8 108.6 8 98C8 87.4 11.4 84 22 84Z"/><g class="bmi"><rect x="19.2" y="90" width="5.6" height="9" rx="2.8"/><path d="M16 96.5a6 6 0 0 0 12 0M22 102.5v2.5M14.5 90.5l15 15"/></g>' : '';
  const el = h('span', { class: 'dface s-' + st, title: title || null, style: { width: size + 'px', height: size + 'px' }, html:
    `<svg width="${size}" height="${size}" viewBox="0 0 120 120" aria-hidden="true"><defs><radialGradient id="${id}" cx="34%" cy="24%" r="92%"><stop offset="0" stop-color="#fff" stop-opacity=".78"/><stop offset=".22" stop-color="#fff" stop-opacity=".3"/><stop offset=".48" stop-color="#fff" stop-opacity="0"/><stop offset=".48" stop-color="#000" stop-opacity="0"/><stop offset=".78" stop-color="#000" stop-opacity=".24"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient></defs>${RING[st]}<g${st === 'muted' ? ' class="fmute"' : ''}>${body}</g>${mark}</svg>` });
  return el;
}

// ---- the braid ---------------------------------------------------------------------------------------------------------------------------
// Two strands that always meet on the axis and pass over each other in turn. Each strand's swell is the voice of its
// side: the user's grows while they are heard, the agent's while it speaks; both are slack at rest and tight and even
// while it thinks.
const SHAPE = { // [waves, the user's height, the agent's height, the user's width, the agent's width]
  listen: [3, 0.14, 0.14, 1.9, 1.9], idle: [3, 0.12, 0.12, 1.9, 1.9], hear: [5, 0.82, 0.3, 2.8, 2], think: [9, 0.26, 0.26, 2.1, 2.1], work: [9, 0.26, 0.26, 2.1, 2.1],
  speak: [5, 0.3, 0.82, 2, 2.8], wait: [3, 0.12, 0.12, 1.9, 1.9], muted: [3, 0.1, 0.12, 1.9, 1.9],
};
function strand(w, mid, n, amp, sign, from, to) { // the piece of one strand between two x positions, as a path
  const step = 3, pts = [];
  for (let x = from; x <= to + 0.01; x += step) {
    const t = x / w, env = Math.sin(Math.PI * t) ** 0.7 * (0.55 + 0.45 * Math.sin(Math.PI * t * 2.3 + 0.6) ** 2); // fuller in the middle, uneven like a voice
    pts.push([x, mid + sign * amp * env * Math.sin(Math.PI * n * t)]);
  }
  return 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L');
}
/** state as for the face; level 0..1 makes the strand of whoever is talking swell with their voice. */
export function braid(state = 'listen', w = 420, ht = 86, level = 1) {
  const [n, ay, aa, wy, wa] = SHAPE[state] || SHAPE.listen, mid = ht / 2, max = ht / 2 - 4;
  const k = 0.55 + 0.45 * Math.max(0, Math.min(1, level));
  const A = { y: ay * max * (state === 'hear' ? k : 1), a: aa * max * (state === 'speak' ? k : 1) };
  const full = (who) => strand(w, mid, n, A[who], who === 'y' ? 1 : -1, 0, w);
  // at every crossing one strand passes over: a short piece of it is drawn again on top, with a gap around it
  let over = '';
  for (let i = 1; i < n; i++) {
    const x = (w * i) / n, who = i % 2 ? 'y' : 'a', d = strand(w, mid, n, A[who], who === 'y' ? 1 : -1, Math.max(0, x - 7), Math.min(w, x + 7));
    over += `<path class="cs" stroke-width="${(who === 'y' ? wy : wa) + 4}" d="${d}"/><path class="${who === 'y' ? 'by' : 'ba'}" stroke-width="${who === 'y' ? wy : wa}" d="${d}"/>`;
  }
  const knot = state === 'wait' ? `<circle class="kn" cx="${w / 2}" cy="${mid}" r="6.5"/>` : '';
  return h('span', { class: 'dbraid b-' + state, html: `<svg class="braid" width="${w}" height="${ht}" viewBox="0 0 ${w} ${ht}" aria-hidden="true"><path class="by" stroke-width="${wy}" d="${full('y')}"/><path class="ba" stroke-width="${wa}" d="${full('a')}"/>${over}${knot}</svg>` });
}
