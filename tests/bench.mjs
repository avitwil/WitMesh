// Speed measurements of the places that grow with use: a long conversation, many conversations, a large memory,
// a text search over a folder. Run: node tests/bench.mjs   (uses a temporary data folder, touches nothing of the user's)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-bench-')); process.env.WITMESH_HOME = path.join(TMP, 'data');
const store = await import('../core/store.mjs'); store.load();
const agent = await import('../core/agent.mjs'), memory = await import('../core/memory.mjs'), { toolByName } = await import('../core/tools/index.mjs');
const ms = async (f, n = 1) => { const t = performance.now(); for (let i = 0; i < n; i++) await f(); return (performance.now() - t) / n; };
const out = {}, line = (role, content, extra = {}) => JSON.stringify({ mid: 'm' + Math.random(), role, content, at: Date.now(), ...extra }) + '\n';
const convDir = path.join(store.DATA, 'conversations');
// one long conversation: 600 turns, each with a tool call and 6 KB of tool output (about 4.5 MB)
let big = ''; for (let i = 0; i < 600; i++) big += line('user', [{ type: 'text', text: 'request ' + i }]) + line('assistant', [{ type: 'tool_use', id: 't' + i, name: 'file_read', input: { path: 'a' } }]) + line('tool', [{ type: 'text', text: 'x'.repeat(6000) }], { id: 't' + i, name: 'file_read' }) + line('assistant', [{ type: 'text', text: 'done ' + i }]);
fs.writeFileSync(path.join(convDir, 'c_big.jsonl'), big);
out['history of a long conversation (4.5 MB), per read'] = await ms(() => agent.history('c_big'), 20);
out['40 steps of one turn reading it (as the loop does)'] = await ms(() => { for (let i = 0; i < 40; i++) agent.history('c_big'); }, 3);
// 300 conversations of 150 KB
const one = big.slice(0, 150000); for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(convDir, `c_${i}.jsonl`), one.slice(0, one.lastIndexOf('\n') + 1));
out['list of 300 conversations'] = await ms(() => agent.conversations(), 5);
// memory: 3000 items
const W = 'coffee morning project client invoice garden server backup birthday doctor travel car phone music book שלום בוקר פרויקט לקוח חשבונית גינה שרת גיבוי יום הולדת רופא נסיעה'.split(' ');
const pick = (n) => Array.from({ length: n }, (_, k) => W[(k * 7 + n * 13 + Math.floor(Math.random() * W.length)) % W.length]).join(' ');
fs.writeFileSync(path.join(store.DATA, 'memory.json'), JSON.stringify({ items: Array.from({ length: 3000 }, (_, i) => ({ id: 'm_' + i, key: 'k.' + i, text: pick(30), scope: 'user', topics: ['personal'], at: i, device: 'd', deviceName: 'D' })), conflicts: [] })); memory.reload();
out['memory search over 3000 items'] = await ms(() => memory.search('the client invoice for the garden project בוקר'), 20);
out['memory save with 3000 items'] = await ms(() => memory.save({ key: 'bench.' + Math.random(), text: 'a new fact about coffee' }), 10);
// text search over a folder of 3000 files; how long the process cannot do anything else
const tree = path.join(TMP, 'tree'); for (let d = 0; d < 30; d++) { fs.mkdirSync(path.join(tree, 'd' + d), { recursive: true }); for (let f = 0; f < 100; f++) fs.writeFileSync(path.join(tree, 'd' + d, f + '.txt'), ('line of text\n').repeat(2000) + (f === 50 ? 'needle here\n' : '')); }
let worst = 0, last = performance.now(); const tick = setInterval(() => { const n = performance.now(); worst = Math.max(worst, n - last - 5); last = n; }, 5);
out['file_search for text in 3000 files (78 MB)'] = await ms(async () => { const r = await toolByName('file_search').handler({ path: tree, text: 'needle' }); if (!String(r).includes('needle here')) throw new Error('search found nothing'); });
await new Promise((r) => setTimeout(r, 20)); clearInterval(tick); out['… longest time the agent was frozen during it'] = worst;
for (const [k, v] of Object.entries(out)) console.log(v.toFixed(1).padStart(9) + ' ms  ' + k);
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(out));
fs.rmSync(TMP, { recursive: true, force: true }); process.exit(0);
