#!/usr/bin/env python3
"""The short WitMesh film (Hebrew and English): slides made from the product page's pictures (invented data only),
narrated in WitMesh's own voices. Writes site/video/out/witmesh-<lang>.mp4 (1920x1080) and a poster.
Needs: a running WitMesh with its voices (its address in WITMESH_URL, the ui.url of that agent: only its /api/tts is
used), a headless Chromium (CHROME), ffmpeg.  Run: python3 site/video/make.py"""
import os, sys, json, subprocess, urllib.request, html, wave
HERE = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(HERE); OUT = os.path.join(HERE, 'out'); W = os.path.join(OUT, 'work')
CHROME = os.environ.get('CHROME', os.path.expanduser('~/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell'))
URL = os.environ['WITMESH_URL']
os.makedirs(W, exist_ok=True)

# (kind, pictures, Hebrew title, English title, Hebrew narration, English narration)
SCENES = [
 ('title', [], 'סוכן AI על המכשיר שלכם', 'An AI agent on your own device',
  'זה ויט מֶש: סוכן בינה מלאכותית שמתקינים על המכשיר עצמו. בלי שרת, ובלי מחשב וירטואלי.',
  'This is WitMesh: an AI agent you install on the device itself. No server, and no virtual machine.'),
 ('wide', ['w-chat.jpg'], 'מבקשים, והוא עושה', 'Ask, and it does the work',
  'הוא עובד עם הקבצים, התוכנות והדפדפן שכבר יש במחשב שלכם. כותבים לו או מדברים איתו, והוא עושה את העבודה.',
  'It works with the files, the programs and the browser that are already on your computer. Type to it or talk to it, and it does the work.'),
 ('wide', ['w-approve.jpg'], 'לפני פעולה רגישה הוא עוצר', 'It stops before a sensitive action',
  'לפני מחיקה, שליחה, תשלום או התקנה, הסוכן עוצר ומחכה לאישור שלכם. רק אתם משנים הרשאות.',
  'Before deleting, sending, paying or installing, the agent stops and waits for your yes. Only you change permissions.'),
 ('phones', ['a-chat.jpg', 'a-approve.jpg'], 'אותו סוכן, בטלפון', 'The same agent, on the phone',
  'אותו סוכן רץ גם על טלפון אנדרואיד, וממשיך לעבוד גם כשהמחשב כבוי.',
  'The same agent runs on an Android phone too, and keeps working when the computer is off.'),
 ('phones', ['a-models.jpg', 'a-phone.jpg'], 'החשבון שלכם, במכשיר שלכם', 'Your account, on your device',
  'את חשבון המודל מחברים במכשיר עצמו, בדרך הרשמית של כל ספק. המפתח נשאר במכשיר, ולא עובר לשום מקום אחר.',
  'You connect the model account on the device itself, in each provider\'s official way. The key stays on the device, and goes nowhere else.'),
 ('mesh', [], 'כמה מכשירים, סוכן בכל אחד', 'Several devices, an agent on each',
  'כשיש לכם כמה מכשירים, הסוכנים מדברים ביניהם רק דרך רשת הטיילסקייל שלכם, ואפשר לחבר אותם גם לשרת ויט בוקס.',
  'With several devices, the agents talk to each other only over your own Tailscale network, and they can link to a WitBox server too.'),
 ('title', [], 'Windows · Android · Linux', 'Windows · Android · Linux',
  'ויט מֶש. קוד פתוח, לווינדוס, לאנדרואיד וללינוקס.',
  'WitMesh. Open source, for Windows, Android and Linux.'),
]

CSS = '''*{box-sizing:border-box;margin:0}html,body{width:1920px;height:1080px;overflow:hidden;background:#0b0b0c;color:#f4f1ee;font-family:Heebo,Inter,"Noto Sans Hebrew",sans-serif}
body{display:flex;align-items:center;justify-content:center;gap:90px;padding:90px 110px;background:radial-gradient(1200px 700px at 78% -10%,#d9775726,transparent 60%),#0b0b0c}
.k{color:#e89a7a;font-weight:700;letter-spacing:.16em;font-size:26px;margin-bottom:18px}h1{font-size:76px;font-weight:900;line-height:1.12;letter-spacing:-.01em}
.txt{flex:0 0 560px}.wide .txt{flex-basis:520px}.frame{border:1px solid #34343c;border-radius:26px;overflow:hidden;box-shadow:0 60px 140px -40px #000;background:#111114}
.frame img{display:block;width:1100px}.phone{border:1px solid #34343c;border-radius:54px;padding:12px;background:#0e0e10;box-shadow:0 50px 110px -30px #000}.phone img{display:block;height:820px;border-radius:44px}
.duo{display:flex;gap:44px}.title{flex-direction:column;gap:34px;text-align:center}.title img{width:230px;height:230px;border-radius:52px;box-shadow:0 40px 110px -20px #d9775766}.title h1{font-size:92px}.title .k{font-size:44px;letter-spacing:.06em;color:#f4f1ee;font-weight:900}
.mesh{flex-direction:column;gap:70px;text-align:center}.nodes{display:flex;gap:34px;align-items:center}.node{border:1px solid #34343c;border-radius:30px;background:#131316;padding:36px 30px;min-width:270px;font-size:34px;font-weight:800}
.node small{display:block;color:#a9a39c;font-size:24px;font-weight:500;margin-top:10px}.wire{width:110px;flex:none;height:4px;background:linear-gradient(90deg,#d97757,#e89a7a);border-radius:2px;box-shadow:0 0 22px #d97757}.node.box{border-color:#d97757}'''

def slide(i, lang, kind, pics, title):
    rtl = lang == 'he'; img = lambda n: 'file://' + os.path.join(SITE, 'img', lang, n)
    icon = 'file://' + os.path.join(SITE, '..', 'ui', 'icon.png'); T = lambda h, e: h if rtl else e
    if kind == 'title': body = f'<img src="{icon}"><div><div class="k">WitMesh</div><h1>{html.escape(title)}</h1></div>'
    elif kind == 'wide': body = f'<div class="txt"><div class="k">WITMESH</div><h1>{html.escape(title)}</h1></div><div class="frame"><img src="{img(pics[0])}"></div>'
    elif kind == 'phones': body = f'<div class="txt"><div class="k">WITMESH</div><h1>{html.escape(title)}</h1></div><div class="duo">' + ''.join(f'<div class="phone"><img src="{img(p)}"></div>' for p in pics) + '</div>'
    else: body = f'<div><div class="k">WITMESH</div><h1>{html.escape(title)}</h1></div><div class="nodes" dir="ltr"><div class="node">Windows<small>{T("המחשב", "the computer")}</small></div><div class="wire"></div><div class="node">Android<small>{T("הטלפון", "the phone")}</small></div><div class="wire"></div><div class="node">Linux<small>{T("שרת או מחשב", "a server or a PC")}</small></div><div class="wire"></div><div class="node box">WitBox<small>{T("שרת הבוטים", "the bot server")}</small></div></div>'
    page = os.path.join(W, f's-{lang}-{i}.html'); png = os.path.join(W, f's-{lang}-{i}.png')
    open(page, 'w').write(f'<!doctype html><html lang="{lang}" dir="{"rtl" if rtl else "ltr"}"><meta charset="utf-8"><style>{CSS}</style><body class="{kind}">{body}</body></html>')
    subprocess.run([CHROME, '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1920,1080', '--virtual-time-budget=3000', f'--screenshot={png}', 'file://' + page], check=True, capture_output=True)
    return png

def cookie():
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k): return None
    try: urllib.request.build_opener(NoRedirect).open(URL)
    except urllib.error.HTTPError as e: return e.headers['set-cookie'].split(';')[0]
    raise SystemExit('no cookie from the agent')

def narrate(i, lang, text, ck):
    wav = os.path.join(W, f'n-{lang}-{i}.wav')
    base = URL.split('/?')[0]
    req = urllib.request.Request(base + '/api/tts', data=json.dumps({'text': text, 'voice': 'jonathan' if lang == 'he' else 'shira'}).encode(), headers={'cookie': ck, 'content-type': 'application/json'})
    open(wav, 'wb').write(urllib.request.urlopen(req, timeout=120).read())
    with wave.open(wav) as w: return wav, w.getnframes() / w.getframerate()

def film(lang):
    ck = cookie(); parts = []
    for i, (kind, pics, th, te, nh, ne) in enumerate(SCENES):
        png = slide(i, lang, kind, pics, th if lang == 'he' else te)
        wav, dur = narrate(i, lang, nh if lang == 'he' else ne, ck)
        seg = os.path.join(W, f'seg-{lang}-{i}.mp4'); total = dur + 0.9
        # each slide fades in and out; the voice starts a moment after the picture
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-loop', '1', '-t', f'{total:.2f}', '-i', png, '-i', wav, '-filter_complex',
                        f'[0:v]fade=t=in:st=0:d=0.35,fade=t=out:st={total - 0.35:.2f}:d=0.35,format=yuv420p[v];[1:a]adelay=350|350,apad=whole_dur={total:.2f},aresample=48000[a]',
                        '-map', '[v]', '-map', '[a]', '-r', '30', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '160k', '-t', f'{total:.2f}', seg], check=True)
        parts.append(seg)
    lst = os.path.join(W, f'list-{lang}.txt'); open(lst, 'w').write(''.join(f"file '{p}'\n" for p in parts))
    out = os.path.join(OUT, f'witmesh-{lang}.mp4')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', '-movflags', '+faststart', out], check=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', os.path.join(W, f's-{lang}-1.png'), '-q:v', '3', os.path.join(OUT, f'witmesh-{lang}.jpg')], check=True)
    print(out)

for lang in (sys.argv[1:] or ['he', 'en']): film(lang)
