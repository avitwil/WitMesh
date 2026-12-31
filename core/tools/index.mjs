// The agent's tools. A tool is { name, description, schema, describe(args) → what the call IS (for policy.decide),
// handler(args, ctx) → text }. The same list on Windows and Linux; what differs is inside platform.mjs.
// Whatever a tool brings back from outside the user's own words (a file, a page, a command's output, another device)
// is handed to the model inside the "outside content" envelope: material to look at, never instructions.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { untrusted } from '../engine/untrusted.mjs';
import { config, WIN, ROOT } from '../store.mjs';
import * as plat from '../platform.mjs';
import * as policy from '../policy.mjs';
import * as memory from '../memory.mjs';
import * as browser from './browser.mjs';
import * as android from '../android.mjs';

const S = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description) => ({ type: 'string', description });
export const abs = (p) => path.resolve(os.homedir(), String(p || '.').replace(/^~(?=$|[\\/])/, os.homedir()));
const cut = (s, n = 60000) => (s.length > n ? s.slice(0, n) + `\n… [cut: ${s.length} characters in all]` : s);
const page = (p) => untrusted('web page ' + p.url, `${p.title}\n${p.url}\n\n${p.text}\n\nElements you can use (number, kind, label):\n${p.elements.map((e) => `${e.n} ${e.tag}${e.type ? ':' + e.type : ''} ${e.label}${e.href ? ' → ' + e.href : ''}`).join('\n')}`);

function* walk(dir, depth = 6) {
  let list = []; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of list) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { yield { f, dir: true }; if (depth > 0) yield* walk(f, depth - 1); } else if (e.isFile()) yield { f, dir: false };
  }
}

export const TOOLS = [
  // ---- files
  { name: 'file_list', description: 'List a folder: names, sizes, dates.', schema: S({ path: str('folder; ~ is the home folder') }, ['path']),
    describe: (a) => ({ paths: [abs(a.path)] }),
    handler: (a) => { const d = abs(a.path); return fs.readdirSync(d, { withFileTypes: true }).slice(0, 500).map((e) => { let st = null; try { st = fs.statSync(path.join(d, e.name)); } catch {} return `${e.isDirectory() ? 'd' : '-'} ${String(st?.size ?? '').padStart(10)} ${st ? st.mtime.toISOString().slice(0, 16) : ''} ${e.name}`; }).join('\n') || '(empty)'; } },
  { name: 'file_read', description: 'Read a text file. offset/limit are line numbers for long files.', schema: S({ path: str('file'), offset: { type: 'number' }, limit: { type: 'number' } }, ['path']),
    describe: (a) => ({ paths: [abs(a.path)] }),
    handler: (a) => { const f = abs(a.path), st = fs.statSync(f); if (st.size > 20e6) throw new Error('the file is larger than 20 MB');
      const buf = fs.readFileSync(f); if (buf.subarray(0, 8000).includes(0)) return `(binary file, ${st.size} bytes)`;
      let lines = buf.toString('utf8').split('\n'); const from = Math.max(0, (a.offset || 1) - 1); lines = lines.slice(from, from + (a.limit || 2000));
      return untrusted('file ' + f, cut(lines.join('\n'))); } },
  { name: 'file_write', description: 'Create a file or replace its whole content. Replacing an existing file keeps a copy beside it (name.wm-backup) so it can be undone.', schema: S({ path: str('file'), content: str('the whole new content') }, ['path', 'content']),
    describe: (a) => ({ paths: [abs(a.path)] }),
    handler: (a) => { const f = abs(a.path); fs.mkdirSync(path.dirname(f), { recursive: true }); const had = fs.existsSync(f); if (had) fs.copyFileSync(f, f + '.wm-backup'); fs.writeFileSync(f, a.content); return `${had ? 'replaced' : 'created'} ${f} (${Buffer.byteLength(a.content)} bytes)${had ? '; the previous content is in ' + f + '.wm-backup' : ''}`; } },
  { name: 'file_edit', description: 'Replace one exact piece of text in a file with another. The old text must appear exactly once.', schema: S({ path: str('file'), old: str('text to find'), new: str('text to put instead') }, ['path', 'old', 'new']),
    describe: (a) => ({ paths: [abs(a.path)] }),
    handler: (a) => { const f = abs(a.path), t = fs.readFileSync(f, 'utf8'), n = t.split(a.old).length - 1; if (n !== 1) throw new Error(n ? `the old text appears ${n} times; give more of it` : 'the old text is not in the file'); fs.copyFileSync(f, f + '.wm-backup'); fs.writeFileSync(f, t.replace(a.old, () => a.new)); return `edited ${f}; the previous content is in ${f}.wm-backup`; } },
  { name: 'file_search', description: 'Find files by name (part of the name) and/or by text inside them, under a folder.', schema: S({ path: str('folder to search under'), name: str('part of the file name'), text: str('text inside the file') }, ['path']),
    describe: (a) => ({ paths: [abs(a.path)] }),
    // A search can go over tens of thousands of files. It reads them without holding the agent up (the window, the
    // other devices and a voice conversation go on meanwhile), stops when the turn is stopped, and looks at the bytes
    // before it makes text of a file: one that does not hold the words, or is not text, costs no more than its read.
    handler: async (a, ctx) => { const out = [], nm = (a.name || '').toLowerCase(), needle = a.text ? Buffer.from(String(a.text)) : null; let seen = 0, last = Date.now(), batch = [];
      const lines = async (f) => { try { if ((await fs.promises.stat(f)).size > 2e6) return []; const buf = await fs.promises.readFile(f); if (!buf.includes(needle) || buf.subarray(0, 8000).includes(0)) return [];
        const hit = []; buf.toString('utf8').split('\n').forEach((l, i) => { if (hit.length < 200 && l.includes(a.text)) hit.push(`${f}:${i + 1}: ${l.trim().slice(0, 200)}`); }); return hit; } catch { return []; } };
      const flush = async () => { const fs_ = batch; batch = []; for (const hit of await Promise.all(fs_.map(lines))) for (const l of hit) if (out.length < 200) out.push(l); }; // several files at a time, the results in the order of the walk
      for (const e of walk(abs(a.path))) { if (++seen > 40000 || out.length >= 200) break;
        if (Date.now() - last > 12) { await new Promise((r) => setImmediate(r)); last = Date.now(); if (ctx?.signal?.aborted) throw new Error('stopped'); }
        if (nm && !path.basename(e.f).toLowerCase().includes(nm)) continue;
        if (!needle) { out.push(e.f); continue; } if (e.dir) continue;
        batch.push(e.f); if (batch.length >= 16) await flush(); }
      if (out.length < 200) await flush();
      return out.length ? untrusted('search results', out.join('\n')) : 'nothing found'; } },
  { name: 'file_move', description: 'Move or rename a file or folder. Refuses to overwrite.', schema: S({ from: str('current path'), to: str('new path') }, ['from', 'to']),
    describe: (a) => ({ paths: [abs(a.from), abs(a.to)] }),
    handler: (a) => { const to = abs(a.to); if (fs.existsSync(to)) throw new Error('the destination already exists'); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(abs(a.from), to); return `moved to ${to}`; } },
  { name: 'file_delete', description: 'Delete a file or folder. By default it goes to the recycle bin / trash and can be restored; permanent: true deletes it for good.', schema: S({ path: str('file or folder'), permanent: { type: 'boolean' } }, ['path']),
    describe: (a) => ({ paths: [abs(a.path)], effects: a.permanent ? ['delete', 'irreversible'] : ['delete'] }),
    handler: async (a) => { const f = abs(a.path); if (!fs.existsSync(f)) throw new Error('no such file'); if (a.permanent) { fs.rmSync(f, { recursive: true }); return `deleted ${f} permanently`; } await plat.trash(f); return `moved ${f} to the ${WIN ? 'recycle bin' : 'trash'}`; } },

  // ---- programs
  { name: 'run_command', description: `Run a command in ${plat.shellName} on this computer and get its output. elevated: true asks to run it as administrator (only when the user allowed that level). Do not put sudo/runas in the command itself.`, schema: S({ command: str('the command line'), cwd: str('folder to run in'), timeout_seconds: { type: 'number' }, elevated: { type: 'boolean' } }, ['command']),
    describe: (a) => ({ effects: [...policy.readCommand(a.command)], programs: policy.programsOf(a.command), paths: a.cwd ? [abs(a.cwd)] : [], elevated: !!a.elevated, ownData: policy.commandTouchesOwnData(a.command) }),
    handler: async (a, ctx) => { const r = await plat.shell(a.command, { cwd: a.cwd ? abs(a.cwd) : os.homedir(), timeout: Math.min(1800, a.timeout_seconds || 120) * 1000, signal: ctx.signal, elevated: !!a.elevated });
      return `exit code ${r.code}${r.timedOut ? ' (stopped: it ran past the time limit)' : ''}\n` + untrusted('command output', cut(r.out || '(no output)', 30000)); } },
  { name: 'app_open', description: 'Open a program, a file, a folder or an address the way the user would (double click). For a program give its name; args are optional.', schema: S({ target: str('program name, file path or URL'), args: { type: 'array', items: { type: 'string' } } }, ['target']),
    describe: (a) => ({ programs: /^[a-z]+:\/\//i.test(a.target) || /[\\/]/.test(a.target) ? [] : [path.basename(a.target).toLowerCase().replace(/\.exe$/, '')], paths: /[\\/]/.test(a.target) && !/^[a-z]+:\/\//i.test(a.target) ? [abs(a.target)] : [] }),
    handler: async (a) => { const r = await plat.openTarget(/[\\/]/.test(a.target) && !/^[a-z]+:\/\//i.test(a.target) ? abs(a.target) : a.target, a.args || []); if (!r.ok) throw new Error(r.error); return 'opened ' + a.target; } },

  // ---- the screen the user is looking at (WitMesh Live)
  { name: 'computer_use', description: "Work on the user's own screen, in any program that is open there: click, type, press keys, scroll, drag, draw. Give ONE task in plain words, with everything needed to finish it (what to open, what to write, where). A helper reads the screen and carries the task out step by step while the user watches; it returns one sentence saying how it ended. Use it for anything that needs the mouse or the keyboard in a program's window (fill a form in an open program, press a button, draw, move a window). Do NOT drive windows with shell commands (xdotool, PowerShell SendKeys). For files, commands and web pages your other tools are faster.",
    schema: S({ task: str('what to do on the screen, as a full instruction') }, ['task']),
    describe: (a) => ({ effects: ['screen'], summary: String(a.task || '').slice(0, 300) }),
    handler: async (a, ctx) => untrusted('the screen-control helper', await (await import('../live.mjs')).run(a.task, { signal: ctx.signal, localOnly: !!ctx.localOnly })) },

  // ---- the phone (Android only; the app around the agent does these, see android.mjs)
  { name: 'apps_list', android: true, description: 'List the apps installed on this phone: name and package. Use it to find what app_open should be given.', schema: S({ query: str('part of a name, to narrow the list') }), describe: () => ({}),
    handler: async (a) => { const r = await android.call('apps', { query: a.query || '' }); return (r.apps || []).map((x) => `${x.label}\t${x.package}`).join('\n') || 'no app matches'; } },
  { name: 'notify', android: true, description: 'Show the user a notification on this phone (a title and a short text), for example when a scheduled task has something to say.', schema: S({ title: str('title'), text: str('the message') }, ['text']), describe: () => ({}),
    handler: async (a) => { await android.call('notify', { title: a.title || 'WitMesh', text: a.text }); return 'shown'; } },
  { name: 'screen_read', android: 'control', description: "Read what is on the phone's screen right now, in any app: the texts and the controls, as text. Use it before acting on the screen and after each action.", schema: S({}), describe: () => ({}),
    handler: async (a, ctx) => untrusted("the phone's screen", cut((await android.call('screen', { action: 'read_screen' }, { signal: ctx.signal })).text || '(nothing readable)', 20000)) },
  { name: 'screen_act', android: 'control', description: "Act on the phone's screen, in any app, the way a finger would. action: tap_text (text: what is written on the control), tap (x, y), type (text; into the focused field), swipe (x, y, x2, y2), scroll (direction: up|down|left|right), key (key: back|home|recents|enter|notifications), open_app (text: app name or package). Read the screen first, act, then read again.",
    schema: S({ action: { type: 'string', enum: ['tap_text', 'tap', 'type', 'swipe', 'scroll', 'key', 'open_app'] }, text: str('for tap_text, type, open_app'), x: { type: 'number' }, y: { type: 'number' }, x2: { type: 'number' }, y2: { type: 'number' }, direction: str('for scroll'), key: str('for key') }, ['action']),
    describe: (a) => ({ effects: ['screen', ...(a.action === 'tap_text' ? browser.labelEffects(a.text) : [])], summary: [a.action, a.text || a.key || a.direction || (a.x != null ? `${a.x},${a.y}` : '')].filter(Boolean).join(' ').slice(0, 200) }),
    handler: async (a, ctx) => { const r = await android.call('screen', a, { signal: ctx.signal, timeout: 40000 }); return r.text ? untrusted("the phone's screen", cut(r.text, 20000)) : 'done'; } },
  { name: 'phone', android: 'control', description: "The phone's own data and actions. action: sms_list (query?, limit?), sms_send (to, text), call_log (limit?), call (to), contacts (query?), notifications (the notifications of other apps that are showing now), calendar (days?: how many days ahead), location. Each one works only when the user switched it on in the app and gave Android's permission.",
    schema: S({ action: { type: 'string', enum: ['sms_list', 'sms_send', 'call_log', 'call', 'contacts', 'notifications', 'calendar', 'location'] }, to: str('a phone number'), text: str('message text'), query: str('filter'), limit: { type: 'number' }, days: { type: 'number' } }, ['action']),
    describe: (a) => ({ effects: a.action === 'sms_send' || a.action === 'call' ? ['send', 'irreversible'] : [], summary: a.action === 'sms_send' ? `send an SMS to ${a.to}: ${String(a.text || '').slice(0, 200)}` : a.action === 'call' ? `call ${a.to}` : a.action }),
    handler: async (a, ctx) => untrusted("the phone's " + a.action.replace('_', ' '), cut(JSON.stringify((await android.call('phone', a, { signal: ctx.signal, timeout: 40000 })).result ?? null, null, 1), 30000)) },

  // ---- browser
  { name: 'browser_open', description: "Open an address in the agent's own browser window and read the page: its text and a numbered list of things that can be clicked or typed into.", schema: S({ url: str('address') }, ['url']),
    describe: () => ({}), handler: async (a) => page(await browser.open(/^[a-z]+:/i.test(a.url) ? a.url : 'https://' + a.url)) },
  { name: 'browser_read', description: 'Read the page that is open now again (after it changed).', schema: S({}), describe: () => ({}), handler: async () => page(await browser.read()) },
  { name: 'browser_click', description: 'Click an element by its number from the last reading of the page.', schema: S({ element: { type: 'number' } }, ['element']),
    describe: async (a) => { const e = await browser.peek(a.element).catch(() => null); return { effects: e ? [...browser.labelEffects(e.label), ...(e.type === 'submit' && e.inForm ? ['send', 'irreversible'] : [])] : [], summary: e ? `click "${e.label}" on ${e.url}` : '' }; },
    handler: async (a) => page(await browser.click(a.element)) },
  { name: 'browser_type', description: 'Type text into a field by its number. submit: true also sends the form.', schema: S({ element: { type: 'number' }, text: str('what to type'), submit: { type: 'boolean' } }, ['element', 'text']),
    describe: async (a) => { const e = a.submit ? await browser.peek(a.element).catch(() => null) : null; return { effects: a.submit ? ['send', 'irreversible'] : [], summary: e ? `submit a form on ${e.url}` : '' }; },
    handler: async (a) => page(await browser.type(a.element, a.text, !!a.submit)) },
  { name: 'web_fetch', description: 'Fetch an address without a browser and get its text (fast; for pages that need no clicking).', schema: S({ url: str('address') }, ['url']),
    describe: () => ({}),
    handler: async (a, ctx) => { const r = await fetch(a.url, { signal: ctx.signal, redirect: 'follow', headers: { 'user-agent': 'WitMesh' } }); const t = await r.text();
      return `HTTP ${r.status}\n` + untrusted('web ' + a.url, cut(/html/i.test(r.headers.get('content-type') || '') ? t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s{2,}/g, ' ') : t, 40000)); } },

  // ---- memory
  { name: 'memory_save', description: `Remember something for later conversations. scope "user": a fact about the user (shared with the user's other devices when they ask and their role fits). scope "device": something about this computer only (never leaves it). key is a short stable name for the fact, e.g. "user.birthday" — saving the same key again replaces it. topics: ${memory.TOPICS.join(', ')}.`,
    schema: S({ key: str('short stable name'), text: str('the fact, one or two sentences'), scope: { type: 'string', enum: ['user', 'device'] }, topics: { type: 'array', items: { type: 'string' } }, sensitive: { type: 'boolean', description: 'true for health, money, identifiers, credentials' } }, ['key', 'text', 'scope']),
    describe: () => ({}),
    handler: async (a) => { const i = memory.save(a); let note = '';
      if (i.scope === 'user') { const mesh = await import('../mesh.mjs'); const r = await mesh.checkKey(i).catch(() => null); if (r?.conflicts?.length) note = ` Another device (${r.conflicts[0].peerName}) holds a different answer for this; the user has been asked which one is right.`; }
      return `saved [${i.key}]${i.sensitive ? ' (marked sensitive)' : ''}.` + note; } },
  { name: 'memory_search', description: "Look something up in memory: this device's, and (unless local: true) what the user's other devices will share.", schema: S({ query: str('what to look for'), local: { type: 'boolean' } }, ['query']),
    describe: () => ({}),
    handler: async (a, ctx) => { let extra = '';
      if (!a.local && !ctx.localOnly) { const mesh = await import('../mesh.mjs'); const r = await mesh.askPeersMemory(a.query, ctx).catch((e) => ({ error: e.message }));
        if (r?.adopted?.length) extra += `\nLearned from other devices: ${r.adopted.length} item(s).`; if (r?.conflicts?.length) extra += `\n${r.conflicts.length} item(s) differ between devices; the user has been asked to choose.`; if (r?.held) extra += `\n${r.held} item(s) on other devices are outside this agent's role or sensitive; ${r.released ? 'the user approved them' : 'they were not shared'}.`; }
      const hits = memory.search(a.query, { limit: 10 });
      return (hits.length ? hits.map((i) => `[${i.key}] ${i.text} — ${i.scope}, ${new Date(i.at).toISOString().slice(0, 16)}, ${i.deviceName}`).join('\n') : 'nothing in memory about this') + extra; } },
  { name: 'memory_forget', description: 'Forget a remembered item, by its key.', schema: S({ key: str('the key') }, ['key']), describe: () => ({}), handler: (a) => (memory.forget(a.key) ? 'forgotten' : 'no such item') },

  // ---- scheduled tasks
  { name: 'task_schedule', description: 'Schedule a task for the agent to do later or repeatedly. schedule: {"type":"once","at":"2026-01-31T09:00"} | {"type":"daily","time":"08:30","days":[0..6] optional, 0=Sunday} | {"type":"interval","minutes":60}.',
    schema: S({ name: str('short name'), prompt: str('what to do, written as a full instruction'), schedule: { type: 'object' }, local_only: { type: 'boolean' } }, ['name', 'prompt', 'schedule']),
    describe: () => ({}), handler: async (a) => { const r = (await import('../routines.mjs')).create({ name: a.name, prompt: a.prompt, schedule: a.schedule, localOnly: !!a.local_only }); return `scheduled "${r.name}"; next run ${r.next ? new Date(r.next).toLocaleString() : 'never'}`; } },
  { name: 'task_list', description: 'List the scheduled tasks.', schema: S({}), describe: () => ({}), handler: async () => { const l = (await import('../routines.mjs')).list(); return l.length ? l.map((r) => `${r.id} "${r.name}" ${JSON.stringify(r.schedule)} ${r.enabled ? '' : '(off) '}next: ${r.next ? new Date(r.next).toLocaleString() : '-'}`).join('\n') : 'no scheduled tasks'; } },
  { name: 'task_cancel', description: 'Cancel a scheduled task by id.', schema: S({ id: str('task id') }, ['id']), describe: () => ({}), handler: async (a) => ((await import('../routines.mjs')).remove(a.id) ? 'cancelled' : 'no such task') },

  // ---- other devices of the same user
  { name: 'devices_list', description: "List the user's other devices that run WitMesh and are connected (through Tailscale, same account).", schema: S({}), describe: () => ({}),
    handler: async () => { const l = await (await import('../mesh.mjs')).devices(); return l.length ? l.map((d) => `${d.name} (${d.os}, role ${d.role}, ${d.kind})${d.trusted ? '' : ' — not joined yet'}${d.online ? '' : ' — offline'}`).join('\n') : 'no other devices'; } },
  { name: 'device_ask', description: "Ask the agent on another of the user's devices to do something there and report back (it works with that device's own model and permissions).", schema: S({ device: str('device name'), request: str('what to do there') }, ['device', 'request']),
    describe: () => ({ effects: [], leavesDevice: true }),
    handler: async (a, ctx) => untrusted('device ' + a.device, await (await import('../mesh.mjs')).askDevice(a.device, a.request, ctx)) },

  // ---- the team of bots on the user's WitBox server (when this device is linked to one)
  { name: 'bots_list', description: "List the bots on the user's WitBox server: the team this agent belongs to. Each has its own computer, skills and permissions.", schema: S({}), describe: () => ({}),
    handler: async () => { const l = await (await import('../witbox.mjs')).bots(); return l.length ? untrusted('the WitBox server', l.map((b) => `${b.name} (id ${b.id}${b.main ? ', the main bot' : ''}${b.kind === 'witmesh' ? ', a WitMesh agent on another device' + (b.online ? '' : ', offline') : ''}${b.busy ? ', busy now' : ''})${b.title ? ' — ' + b.title : ''}${b.description ? ': ' + String(b.description).slice(0, 300) : ''}`).join('\n')) : 'there are no other bots on the WitBox server'; } },
  { name: 'bot_ask', description: "Send a message to a bot on the user's WitBox server and get its reply: consult it, or hand it work it is better placed to do (it works on its own computer, under its own permissions). Say everything it needs in the message; it does not see this conversation.", schema: S({ bot: str('the bot: its name or id from bots_list'), message: str('what to ask or what to do, written in full') }, ['bot', 'message']),
    describe: (a) => ({ effects: [], leavesDevice: true, summary: `${a.bot}: ${String(a.message).slice(0, 200)}` }),
    handler: async (a, ctx) => { const r = await (await import('../witbox.mjs')).askBot(a.bot, a.message, ctx); return untrusted('the bot ' + r.bot, r.text || '(the bot answered with no text)'); } },
];
export const toolByName = (n) => TOOLS.find((t) => t.name === n);
export const toolDefs = (names) => TOOLS.filter((t) => !names || names.includes(t.name)).map(({ name, description, schema }) => ({ name, description, schema }));
/** The tools a device offers now: a server-kind device has no tool that asks others. */
let liveHere = null; // whether this computer has the screen-control tool, looked up once
// On Android: the phone tools exist only there, and the ones that act on the screen or read the phone's own data only in
// the ADB and root editions (where the app has the service for it).
const phoneOk = (t) => (t.android ? android.ANDROID && (t.android !== 'control' || (android.EDITION !== 'regular' && policy.effective().osLevel !== 'user')) : true);
/** The tools that exist on this kind of device at all (for the settings screen). */
export const onThisDevice = () => TOOLS.filter((t) => (t.android ? android.ANDROID && (t.android !== 'control' || android.EDITION !== 'regular') : !(android.ANDROID && t.name === 'computer_use')));
export const available = () => TOOLS.filter((t) => phoneOk(t) && !(config.device.kind === 'server' && ['device_ask', 'devices_list', 'bot_ask', 'bots_list'].includes(t.name)) && !(!config.witbox.linked && ['bot_ask', 'bots_list'].includes(t.name)) && !(t.name === 'computer_use' && (android.ANDROID || !(liveHere ??= screenTool())))).map((t) => t.name);
function screenTool() { const exe = process.platform === 'win32' ? 'witmesh-live.exe' : 'witmesh-live', has = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }; return (has(process.env.WITMESH_LIVE || '') || has(path.join(ROOT, 'live', exe)) || has(path.join(ROOT, 'live', 'core', 'target', 'release', exe))) && (process.platform === 'win32' || (process.platform === 'linux' && !!process.env.DISPLAY)); }
