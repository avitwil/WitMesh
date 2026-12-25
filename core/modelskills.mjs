// What each model is good at, so that automatic choice can give a request to the model that suits it.
// Taken from WitBox (server/model-skills.mjs) and cut down to one agent: the ratings start from the model's family
// (its name) and are moved by what its provider says about it. A model is rated on a few kinds of work (1 = weak …
// 5 = the best there is) and has a level (1 = small and fast … 4 = the strongest and costliest). These are starting
// points, not measurements.
export const KINDS = ['code', 'design', 'writing', 'reasoning', 'vision', 'video', 'computer', 'research', 'speed'];
const R = (level, code, design, writing, reasoning, vision, video, computer, research, speed) => ({ level, code, design, writing, reasoning, vision, video, computer, research, speed });
// first match wins; the name is the model's own id, without the account it comes through
const FAMILIES = [
  [/claude.*fable|claude.*mythos/, R(4, 5, 5, 5, 5, 4, 2, 5, 5, 2)],
  [/claude.*opus/, R(3, 5, 4, 5, 5, 4, 2, 5, 4, 3)],
  [/claude.*sonnet/, R(2, 4, 4, 4, 4, 4, 2, 4, 4, 4)],
  [/claude.*haiku/, R(1, 3, 3, 3, 3, 3, 1, 3, 3, 5)],
  [/gpt.*astra/, R(4, 5, 4, 4, 5, 4, 2, 4, 4, 2)],
  [/gpt.*terra/, R(2, 3, 4, 3, 3, 5, 3, 5, 3, 4)],
  [/gpt.*(luna|mini|nano)/, R(1, 3, 3, 3, 3, 3, 1, 3, 3, 5)],
  [/gpt.*codex/, R(3, 5, 3, 3, 4, 3, 1, 4, 3, 3)],
  [/gpt.*sol|^gpt-[\d.]+$|^o\d/, R(3, 4, 4, 4, 4, 4, 2, 4, 4, 4)],
  [/gemini.*orchestrator/, R(3, 4, 4, 4, 4, 5, 4, 5, 4, 3)],
  [/gemini.*(flash|hydrogen)/, R(1, 3, 3, 3, 3, 4, 4, 3, 3, 5)],
  [/gemini.*argon/, R(2, 4, 4, 4, 4, 5, 4, 4, 4, 4)],
  [/gemini/, R(3, 4, 5, 4, 4, 5, 5, 4, 4, 3)],
  [/grok/, R(3, 4, 3, 4, 4, 4, 2, 4, 5, 3)],
  [/composer/, R(2, 4, 3, 3, 3, 3, 1, 3, 3, 5)],
  [/muse/, R(2, 3, 4, 4, 3, 4, 3, 3, 3, 4)],
];
const UNKNOWN = R(2, 3, 3, 3, 3, 3, 2, 3, 3, 3);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(n) || lo)));
const bare = (name) => { const s = String(name || '').toLowerCase(); return /^[\w.-]+\/[\w.:@+-]+$/.test(s) ? s.split('/').pop() : s; };
/** How new the model is within its family: "gpt-6.2-sol" → 6.2 (0 when the name carries no number). */
export const versionOf = (name) => { const m = /(\d+(?:[.-]\d+)?)/.exec(bare(name).replace(/^claude-(\w+)-/, '$1 ')); return m ? Number(m[1].replace('-', '.')) || 0 : 0; };

/** { level, code, design, … } of a model. desc: what its provider says about it, when it says anything. */
export function rate(name, desc = '') {
  const n = bare(name), base = { ...(FAMILIES.find(([re]) => re.test(n))?.[1] || UNKNOWN) }, d = String(desc || '').toLowerCase();
  if (d) {
    if (/most capable|complex|professional/.test(d)) { base.level = Math.max(base.level, 4); base.reasoning = Math.max(base.reasoning, 5); }
    if (/fast|affordable|efficient|easier|simpler|lightweight/.test(d)) base.speed = Math.max(base.speed, 4);
    if (/affordable|easier|simpler|lightweight/.test(d)) base.level = Math.min(base.level, 1);
    if (/visual|vision|image/.test(d)) base.vision = 5;
    if (/computer use|browser/.test(d)) base.computer = 5;
    if (/cod(e|ing)/.test(d)) base.code = Math.max(base.code, 4);
    if (/video/.test(d)) base.video = Math.max(base.video, 4);
    if (/research|search/.test(d)) base.research = Math.max(base.research, 4);
    if (/legacy/.test(d)) for (const k of KINDS) if (k !== 'speed') base[k] = Math.max(1, base[k] - 1);
  }
  return base;
}

/**
 * The model of `pool` for a request. kind: one of KINDS (or anything else: general work) · complexity 1-4 ·
 * meta(id) → { name, desc }: the model's own name behind a pool id, and what its provider says of it.
 * A trivial request goes to the quickest small model. Otherwise: among the models strong enough for the request,
 * the best at this kind of work, a stronger model than needed counting for less; between equals the less costly
 * one, then the newer one.
 */
export function pick(pool, { kind = '', complexity = 2, meta = (id) => ({ name: id }) } = {}) {
  const rows = pool.map((id, i) => { const m = meta(id) || {}; return { id, i, r: rate(m.name || id, m.desc), v: versionOf(m.name || id) }; });
  if (!rows.length) return null;
  const top = Math.max(...rows.map((x) => x.r.level)), want = Math.min(clamp(complexity, 1, 4), top);
  const able = rows.filter((x) => x.r.level >= want);
  if (complexity <= 1) return able.sort((a, b) => a.r.level - b.r.level || b.r.speed - a.r.speed || a.i - b.i)[0];
  // a model stronger (and costlier) than the request needs has to be better at the work by a full point per level to be chosen
  const k = KINDS.includes(kind) && kind !== 'speed' ? kind : null, score = (x) => (k ? x.r[k] : (x.r.reasoning + x.r.writing) / 2) - (x.r.level - want);
  return able.sort((a, b) => score(b) - score(a) || a.r.level - b.r.level || b.v - a.v || a.i - b.i)[0];
}
/** The pool in the order pick() would choose from it: the first is pick()'s choice, the rest the next best for the same request. */
export function ranked(pool, opts = {}) {
  const out = []; let rest = [...new Set(pool)];
  while (rest.length) { const h = pick(rest, opts); if (!h) break; out.push(h.id); rest = rest.filter((x) => x !== h.id); }
  return out;
}

// ---- what kind of request is this -------------------------------------------------------------------------------------------
export const CLASSIFY_PROMPT = (text) => `Classify this request for an AI agent.\n<request>\n${String(text).slice(0, 3000)}\n</request>\nReturn ONLY JSON: {"complexity":1-4,"kind":"code"|"design"|"writing"|"reasoning"|"vision"|"video"|"computer"|"research"|"chat"}\ncomplexity: 1 = chit-chat, simple question, lookup, triage/classification; 2 = routine multi-step task, using tools/apps, summaries, drafting; 3 = hard reasoning, long multi-app workflows, coding, analysis, planning; 4 = exceptionally hard, long-horizon, research-grade.\nkind = the main skill the work needs: code (programming, scripts, debugging) · design (visual design, UI, graphics, layout, slides) · writing (texts, mail, translation, summaries) · reasoning (analysis, planning, maths, decisions) · vision (understanding images, screenshots, documents as pictures) · video (video or audio: watching, cutting, producing) · computer (operating a desktop, a browser or apps step by step) · research (finding and checking current information on the web) · chat (anything else).`;
export function readClass(out) {
  const j = JSON.parse((String(out).match(/\{[\s\S]*\}/) || ['{}'])[0]);
  return { complexity: clamp(j.complexity || 2, 1, 4), kind: KINDS.includes(j.kind) ? j.kind : 'chat' };
}
// The same question answered from the words alone, for when no small model is at hand to ask (or it did not answer).
const WORDS = [
  ['code', /\b(code|script|bug|debug|function|compile|python|javascript|typescript|node|git|regex|sql|api|docker|stack trace)\b|קוד|סקריפט|באג|פונקצי|תכנת|לתכנת|קומפיל/i],
  ['design', /\b(design|logo|layout|slide|ui|mockup|poster|css|figma)\b|עיצוב|לעצב|לוגו|מצגת|שקופי/i],
  ['research', /\b(research|search the web|look up|latest|news|compare|find out|sources?)\b|חפש|תחפש|מחקר|חדשות|להשוות|השוואה|מקורות|תבדוק באינטרנט/i],
  ['computer', /\b(open|click|browser|install|download|window|app|folder|file|desktop|settings)\b|תפתח|פתח את|לחץ|דפדפן|תתקין|להתקין|תוריד|חלון|תיקי|קובץ|קבצים|שולחן העבודה|הגדרות/i],
  ['vision', /\b(image|picture|photo|screenshot|scan)\b|תמונה|צילום מסך|סריקה/i],
  ['video', /\b(video|audio|clip|podcast|subtitles?)\b|וידאו|סרטון|הקלטה|כתוביות/i],
  ['writing', /\b(write|draft|e-?mail|letter|translate|summari[sz]e|rewrite|proofread|post)\b|כתוב|תכתוב|לנסח|נסח|מייל|מכתב|תרגם|לתרגם|סכם|לסכם|סיכום|פוסט/i],
  ['reasoning', /\b(analy[sz]e|plan|decide|calculate|why|explain|strategy|prove|compare options)\b|נתח|לנתח|תכנן|לתכנן|תחשב|חשב|למה|הסבר|אסטרטגי|להחליט/i],
];
export function guess(text) {
  const t = String(text || '').trim(), kind = WORDS.find(([, re]) => re.test(t))?.[0] || 'chat';
  let complexity = t.length < 25 && !/[?？]/.test(t) ? 1 : t.length > 900 || /\b(step by step|thoroughly|in depth|architecture|refactor|research)\b|לעומק|ביסודיות|ארכיטקטור|מחקר מקיף/i.test(t) ? 3 : 2;
  if (kind === 'code' && complexity < 3 && t.length > 200) complexity = 3;
  if (kind === 'chat' && t.length < 120) complexity = Math.min(complexity, 1 + (/[?？]/.test(t) ? 0 : 0));
  return { complexity, kind };
}
