// The few things WitMesh's own page may ask of the program around it (the avatar window, its menu, the chat next to it).
// Nothing here reaches files or the system: only the named messages below go through.
const { contextBridge, ipcRenderer } = require('electron');
const SEND = ['avatar-drag', 'avatar-menu', 'menu-pick', 'mini-close', 'open-main', 'set-avatar', 'voice-state', 'live'];
const subs = new Set();
ipcRenderer.on('cmd', (e, what) => { for (const f of subs) { try { f(what); } catch {} } });
contextBridge.exposeInMainWorld('witmesh', {
  send: (channel, data) => { if (SEND.includes(channel)) ipcRenderer.send(channel, data); },
  invoke: (channel) => (channel === 'prefs' ? ipcRenderer.invoke('prefs') : Promise.reject(new Error('unknown'))),
  on: (f) => { subs.add(f); return () => subs.delete(f); },
});
