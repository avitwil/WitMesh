// A stand-in model for screenshots and demos: it answers a few fixed requests with fixed words, so every picture on the
// product page shows invented data only. Speaks the OpenAI chat-completions wire. Run: node site/demo-model.mjs [port]
import http from 'node:http';
const port = Number(process.argv[2] || 7801);
const last = (m, role) => { const t = [...m].reverse().find((x) => x.role === role); return t ? (typeof t.content === 'string' ? t.content : (t.content || []).map((p) => p.text || '').join(' ')) : ''; };
const he = (s) => /[\u0590-\u05ff]/.test(s);
// each scene: when the user's words match, the model first calls the tools (one round each), then says the answer
const SCENES = [
  { on: /קבצים|which files/i, calls: (u, a) => [{ name: 'file_list', args: { path: a.dir } }],
    say: (u) => he(u) ? 'בתיקייה **אתר חדש** יש 5 קבצים:\n\n| קובץ | מה יש בו |\n|---|---|\n| הצעת מחיר.docx | הצעה ללקוח, 3 עמודים |\n| לוח זמנים.xlsx | 12 משימות, 4 באיחור |\n| לוגו.png | הלוגו בגרסה הסופית |\n| סיכום פגישה.md | הפגישה מיום שלישי |\n| תקציב.xlsx | תקציב לרבעון הבא |\n\nרוצה שאסכם את המשימות שבאיחור?' : 'The folder **New site** has 5 files:\n\n| File | What is in it |\n|---|---|\n| Quote.docx | Offer to the client, 3 pages |\n| Schedule.xlsx | 12 tasks, 4 late |\n| Logo.png | The final logo |\n| Meeting notes.md | Tuesday\'s meeting |\n| Budget.xlsx | Next quarter\'s budget |\n\nShould I sum up the late tasks?' },
  { on: /מחק|delete/i, calls: (u, a) => [{ name: 'file_delete', args: { path: a.dir + (he(u) ? '/טיוטה ישנה.docx' : '/Old draft.docx') } }],
    say: (u) => he(u) ? 'הקובץ עבר לסל המיחזור. אפשר לשחזר אותו משם.' : 'The file is in the recycle bin. You can restore it from there.' },
  { on: /סוללה|battery/i, calls: () => [{ name: 'run_command', args: { command: 'dumpsys battery | grep level' } }],
    say: (u) => he(u) ? 'הסוללה ב-100%, והטלפון מחובר לטעינה.' : 'The battery is at 100% and the phone is charging.' },
  { on: /תזכיר|remind/i, calls: (u) => [{ name: 'task_schedule', args: { name: he(u) ? 'תזכורת: פגישה עם נועה' : 'Reminder: meeting with Noa', schedule: { type: 'daily', time: '08:30' }, prompt: he(u) ? 'להזכיר על הפגישה עם נועה ב-10:00' : 'Remind about the meeting with Noa at 10:00' } }],
    say: (u) => he(u) ? 'קבעתי תזכורת לכל בוקר ב-08:30. היא תגיע כהתראה בטלפון, גם כשהמחשב כבוי.' : 'I set a reminder for every morning at 08:30. It arrives as a notification on the phone, also when the computer is off.' },
  { on: /מחשב|computer/i, calls: (u, a) => [{ name: 'device_ask', args: { device: a.peer || 'Dana-PC', task: he(u) ? 'לספור כמה קבצים יש בתיקיית אתר חדש' : 'count the files in the New site folder' } }],
    say: (u) => he(u) ? 'שאלתי את המחשב: בתיקייה **אתר חדש** יש 5 קבצים, והאחרון שהשתנה הוא "לוח זמנים.xlsx".' : 'I asked the computer: the **New site** folder has 5 files, and the last one changed is "Schedule.xlsx".' },
];
const args = { dir: process.env.DEMO_DIR || '', peer: process.env.DEMO_PEER || '' };
http.createServer((req, res) => {
  if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'demo-1' }] })); }
  let raw = ''; req.on('data', (c) => (raw += c)); req.on('end', () => {
    let body; try { body = JSON.parse(raw); } catch { body = { messages: [] }; }
    const m = body.messages || [], u = last(m, 'user'), sc = SCENES.find((s) => s.on.test(u)), afterTool = m.length && m[m.length - 1].role === 'tool';
    const names = new Set((body.tools || []).map((t) => t.function?.name || t.name));
    const calls = sc && !afterTool ? sc.calls(u, args).filter((c) => !names.size || names.has(c.name)) : [];
    const text = calls.length ? '' : sc ? sc.say(u) : he(u) ? 'אני כאן. אפשר לבקש ממני לעבוד עם הקבצים, התוכנות והדפדפן במכשיר הזה.' : 'I am here. Ask me to work with the files, the programs and the browser on this device.';
    res.writeHead(200, { 'content-type': 'text/event-stream' }); const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    if (text) for (const piece of text.match(/[\s\S]{1,24}/g)) send({ choices: [{ delta: { content: piece } }] });
    if (calls.length) send({ choices: [{ delta: { tool_calls: calls.map((c, i) => ({ index: i, id: 'call_' + Date.now().toString(36) + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }] });
    send({ choices: [{ delta: {}, finish_reason: calls.length ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 120, completion_tokens: 60 } }); res.end('data: [DONE]\n\n');
  });
}).listen(port, '127.0.0.1', () => console.log('demo model on http://127.0.0.1:' + port + '/v1'));
