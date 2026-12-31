// What is kept between reads (a conversation's parsed lines, its title, a memory item's words) must never show an
// old answer; and a search over files must not hold the agent up, must stop when asked, and must skip what is not text.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { scratch } from './helpers.mjs';

const dir = scratch('growth');
const store = await import('../core/store.mjs'); store.load();
const agent = await import('../core/agent.mjs'), memory = await import('../core/memory.mjs'), { toolByName } = await import('../core/tools/index.mjs');
const { startServers } = await import('../core/server.mjs');
const file = (id) => path.join(store.DATA, 'conversations', id + '.jsonl');
const line = (role, t, extra = {}) => JSON.stringify({ role, content: [{ type: 'text', text: t }], at: Date.now(), ...extra }) + '\n';

test('a conversation read again shows what was added, by the agent or by anything else', () => {
  assert.deepEqual(agent.history('c_new'), []);
  agent.add('c_new', { role: 'user', content: [{ type: 'text', text: 'first' }] });
  assert.equal(agent.history('c_new').length, 1);
  agent.add('c_new', { role: 'assistant', content: [{ type: 'text', text: 'second' }] });
  assert.deepEqual(agent.history('c_new').map((m) => m.content[0].text), ['first', 'second']);
  fs.appendFileSync(file('c_new'), line('user', 'third'));                       // written from outside
  assert.deepEqual(agent.history('c_new').map((m) => m.content[0].text), ['first', 'second', 'third']);
  fs.appendFileSync(file('c_new'), '{"role":"user","content":[{"type":"text","text":"ha');   // a line still being written
  assert.equal(agent.history('c_new').length, 3);
  fs.appendFileSync(file('c_new'), 'lf"}]}\n');
  assert.deepEqual(agent.history('c_new').map((m) => m.content[0].text), ['first', 'second', 'third', 'half']);
});
test('the list a caller gets is its own: changing it does not change the next read', () => {
  const a = agent.history('c_new'); a.pop(); a.push({ role: 'user', content: [] });
  assert.equal(agent.history('c_new').at(-1).content[0].text, 'half');
});
test('a conversation that was replaced or deleted is read anew', () => {
  fs.writeFileSync(file('c_new'), line('user', 'other') + line('assistant', 'answer'));
  assert.deepEqual(agent.history('c_new').map((m) => m.content[0].text), ['other', 'answer']);
  fs.writeFileSync(file('c_new'), line('user', 'short'));                         // smaller than before
  assert.deepEqual(agent.history('c_new').map((m) => m.content[0].text), ['short']);
  agent.forgetConversation('c_new');
  assert.deepEqual(agent.history('c_new'), []);
  agent.add('c_new', { role: 'user', content: [{ type: 'text', text: 'again' }] });
  assert.deepEqual(agent.history('c_new').map((m) => m.content[0].text), ['again']);
});
test('many conversations in use: each still reads right', () => {
  for (let i = 0; i < 12; i++) agent.add('c_m' + i, { role: 'user', content: [{ type: 'text', text: 'conv ' + i }] });
  for (let r = 0; r < 2; r++) for (let i = 0; i < 12; i++) assert.equal(agent.history('c_m' + i)[0].content[0].text, 'conv ' + i);
});
test('the list of conversations: titles, order, a title that comes late, a long first message, a deleted one', () => {
  for (const c of agent.conversations()) agent.forgetConversation(c.id);
  fs.writeFileSync(file('c_note'), JSON.stringify({ role: 'note', kind: 'error', text: 'x' }) + '\n');
  assert.equal(agent.conversations().find((c) => c.id === 'c_note').title, 'c_note');
  fs.appendFileSync(file('c_note'), line('user', 'the title arrives'));
  assert.equal(agent.conversations().find((c) => c.id === 'c_note').title, 'the title arrives');
  fs.writeFileSync(file('c_long'), JSON.stringify({ role: 'note', kind: 'x', text: 'n'.repeat(90000) }) + '\n' + line('user', 'after a long line'));
  assert.equal(agent.conversations().find((c) => c.id === 'c_long').title, 'after a long line');
  fs.writeFileSync(file('c_big'), line('user', 'T'.repeat(200000)));
  assert.equal(agent.conversations().find((c) => c.id === 'c_big').title, 'T'.repeat(60));
  fs.utimesSync(file('c_note'), new Date(), new Date(Date.now() + 5000));
  assert.equal(agent.conversations()[0].id, 'c_note');
  agent.forgetConversation('c_note'); fs.writeFileSync(file('c_note'), line('user', 'a new one with the old name'));
  assert.equal(agent.conversations().find((c) => c.id === 'c_note').title, 'a new one with the old name');
  fs.unlinkSync(file('c_long'));                                                    // removed from outside
  assert.ok(!agent.conversations().some((c) => c.id === 'c_long'));
});
test('memory search follows an item that was changed or forgotten', () => {
  memory.save({ key: 'drink', text: 'likes espresso in the morning' });
  assert.equal(memory.search('espresso')[0]?.key, 'drink');
  memory.save({ key: 'drink', text: 'switched to green tea' });
  assert.equal(memory.search('espresso').length, 0);
  assert.equal(memory.search('green tea')[0]?.key, 'drink');
  memory.forget('drink');
  assert.equal(memory.search('green tea').length, 0);
  memory.save({ key: 'בוקר', text: 'שותה קפה בבוקר' });
  assert.equal(memory.search('הבוקר')[0]?.key, 'בוקר');
});
test('file_search: finds text and names, skips what is not text, keeps the agent free, stops when asked', async () => {
  const tree = path.join(dir, 'tree'); fs.mkdirSync(path.join(tree, 'sub'), { recursive: true });
  for (let i = 0; i < 400; i++) fs.writeFileSync(path.join(tree, 'sub', `f${i}.txt`), 'plain line\n'.repeat(3000) + (i % 100 === 7 ? 'the needle is here\n' : ''));
  fs.writeFileSync(path.join(tree, 'photo.bin'), Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from('needle in a binary file\n')]));
  fs.writeFileSync(path.join(tree, 'עברית.txt'), 'שורה ראשונה\nכאן המחט needle\n');
  const search = toolByName('file_search').handler;
  let ticks = 0; const t = setInterval(() => ticks++, 2);
  const r = await search({ path: tree, text: 'needle' }, {}); clearInterval(t);
  const hits = r.split('\n').filter((l) => l.includes('needle'));
  assert.equal(hits.filter((l) => /f\d+\.txt:3001: the needle is here/.test(l)).length, 4);
  assert.ok(hits.some((l) => l.includes('עברית.txt:2: כאן המחט needle')));
  assert.ok(!r.includes('photo.bin'), 'a binary file is not text');
  assert.ok(ticks > 0, 'timers ran while the search worked');
  assert.match(await search({ path: tree, name: 'f39' }, {}), /f39\.txt/);
  assert.equal(await search({ path: tree, text: 'no such words anywhere' }, {}), 'nothing found');
  assert.equal(await search({ path: path.join(dir, 'missing'), text: 'x' }, {}), 'nothing found');
  const ctl = new AbortController(); setTimeout(() => ctl.abort(), 1);
  for (let i = 400; i < 3000; i++) fs.writeFileSync(path.join(tree, 'sub', `f${i}.txt`), 'plain line\n'.repeat(300));
  await assert.rejects(search({ path: tree, text: 'needle-that-is-not-there' }, { signal: ctl.signal }), /stopped/);
});
test('a request that is not JSON gets a clear refusal, not an internal error', async () => {
  const s = await startServers({ uiPort: 0 }), base = `http://127.0.0.1:${s.uiPort}`;
  const cookie = (await fetch(s.url, { redirect: 'manual' })).headers.get('set-cookie').split(';')[0];
  try {
    const r = await fetch(base + '/api/stop', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{not json' });
    assert.equal(r.status, 400); assert.match((await r.json()).error, /JSON/);
    const ok = await fetch(base + '/api/stop', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{"conv":"none"}' });
    assert.equal(ok.status, 200);
  } finally { s.app.close(); s.door.close(); s.app.closeAllConnections?.(); s.door.closeAllConnections?.(); }
});
