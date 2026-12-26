// The "model" of the stand-in command-line agent (tests/mock-acp-agent.mjs) for tests/cli.test.mjs.
export default function brain(rq) {
  const { user, results } = rq;
  if (/list my tasks/.test(user)) return results.length ? { text: 'Your tasks: ' + results.map((r) => r.text).join(' ').slice(0, 200) } : { calls: [{ name: 'task_list', args: {} }] };
  if (/delete the note/.test(user)) return results.length ? { text: 'Result: ' + results[0].text.slice(0, 120) } : { calls: [{ name: 'file_delete', args: { path: process.env.MOCK_ACP_NOTE } }] };
  if (/use your own shell/.test(user)) return results.length ? { text: 'My own tool was refused.' } : { builtin: true };
  if (/talk slowly/.test(user)) return { text: 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty '.repeat(6), chunkMs: 60 };
  if (/what did I say first/.test(user)) return { text: /list my tasks/.test(rq.history) ? 'You first asked for your tasks.' : 'I do not know.' };
  if (/limit/.test(user)) return { status: 429, error: 'usage limit reached' };
  return { text: 'Hello from the mock agent.' };
}
