// Shared by the tests: a scratch data folder per test file, and a stand-in model that speaks OpenAI Chat Completions.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function scratch(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `witmesh-${name}-`));
  process.env.WITMESH_HOME = dir; return dir;
}
/** script(messages, n) → { text } | { calls: [{ name, args }] }. Returns { url, requests, close }. */
export async function mockModel(script) {
  const requests = [];
  const srv = http.createServer((req, res) => {
    if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'mock-1' }] })); }
    let raw = ''; req.on('data', (c) => (raw += c)); req.on('end', () => {
      const body = JSON.parse(raw); requests.push({ body, auth: req.headers.authorization || '' });
      const r = script(body.messages, requests.length, body) || { text: 'ok' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      if (r.text) send({ choices: [{ delta: { content: r.text } }] });
      if (r.calls) send({ choices: [{ delta: { tool_calls: r.calls.map((c, i) => ({ index: i, id: 'call_' + requests.length + '_' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }] });
      send({ choices: [{ delta: {}, finish_reason: r.calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } });
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}/v1`, requests, close: () => srv.close() };
}
export const lastToolText = (messages) => { const m = [...messages].reverse().find((x) => x.role === 'tool'); return m ? String(m.content) : ''; };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
