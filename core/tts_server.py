"""The agent's voice, on this computer: WitBox's BlueTTS worker (tts/blue_server.py there), Hebrew and English.
Listens on the loopback interface only, under a path that is a secret of this run:
POST <secret> {"text": "...", "rate": 1.0, "voice": "jonathan"} -> audio/wav. Nothing leaves this machine.
Arguments: the port, the secret path, the bundle folder (onnx/, voices/, frontend/)."""
import io, json, os, re, sys, threading, time, wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np
from blue_onnx import BlueTTS, load_voice_style

PORT, SECRET, BUNDLE = int(sys.argv[1]), sys.argv[2], sys.argv[3]

# WitMesh started this worker and is its only client: it holds our stdin open, and when that closes (WitMesh was closed,
# killed, crashed) the worker leaves too instead of holding its models in memory for nobody.
def _leave_with_parent():
    try:
        while sys.stdin.buffer.read(4096): pass
    except Exception: pass
    os._exit(0)
threading.Thread(target=_leave_with_parent, daemon=True).start()

VOICES = os.path.join(BUNDLE, 'voices')
names = sorted(f[:-5] for f in os.listdir(VOICES) if re.fullmatch(r'[a-z0-9_-]{1,40}\.json', f))
first = 'jonathan' if 'jonathan' in names else names[0]
tts = BlueTTS(onnx_dir=os.path.join(BUNDLE, 'onnx'), style_json=os.path.join(VOICES, first + '.json'))
styles = {}  # name -> style, loaded when first asked for
lock = threading.Lock()

def synth(text, rate, name):
    text = re.sub(r'\s+', ' ', text).strip()[:1200]
    name = name if name in names else first
    lang = 'he' if re.search(r'[\u0590-\u05ff]', text) else 'en'
    with lock:
        if name not in styles: styles[name] = load_voice_style([os.path.join(VOICES, name + '.json')])
        samples, sr = tts.synthesize(text, lang=lang, speed=max(0.6, min(2.0, rate)), style=styles[name])
    pcm = (np.clip(np.asarray(samples, dtype=np.float32).reshape(-1), -1.0, 1.0) * 32767.0).astype('<i2')
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(int(sr)); w.writeframes(pcm.tobytes())
    return buf.getvalue()

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _send(self, code, body, kind='text/plain'):
        self.send_response(code); self.send_header('content-type', kind); self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.path != SECRET: return self._send(404, b'')
        self._send(200, json.dumps({'voices': names}).encode(), 'application/json')
    def do_POST(self):
        if self.path != SECRET: return self._send(404, b'')
        try:
            body = json.loads(self.rfile.read(int(self.headers.get('content-length', 0))) or b'{}')
            self._send(200, synth(str(body.get('text', '')), float(body.get('rate') or 1), str(body.get('voice') or '')), 'audio/wav')
        except Exception as e:
            self._send(500, str(e).encode())

srv = ThreadingHTTPServer(('127.0.0.1', PORT), H); srv.daemon_threads = True
synth('שלום', 1.0, first)  # warm up
print('tts ready', flush=True)
srv.serve_forever()
