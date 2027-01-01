#!/usr/bin/env python3
"""The WitMesh product page, as a draft to look at before it goes into the WitBox website.
Writes site/preview/witmesh.html (English) and site/preview/he/witmesh.html (Hebrew). The look is the WitBox site's:
its style.css and app.js are copied into the preview folder from a WitBox checkout (WITBOX_SITE, read only), and the
page uses the same building blocks (page-head, feature, cards, steps, frame, phone). The pictures in site/img are taken
from WitMesh running on invented data (site/demo-model.mjs).
Run:  python3 site/build.py"""
import os, shutil, json, html
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'preview')
WITBOX_SITE = os.environ.get('WITBOX_SITE', os.path.expanduser('~/claude_agent/site'))
VERSION = json.load(open(os.path.join(HERE, '..', 'package.json')))['version']
REPO = 'https://github.com/avitwil/WitMesh'
ANDROID_VERSION = '0.2.0'   # the Android app is released separately; its files stay on their own release
REL = f'{REPO}/releases/download/v{VERSION}/'          # pinned to the version, so a later release cannot break a link
AREL = f'{REPO}/releases/download/v{ANDROID_VERSION}/'
WIN = f'WitMesh-Setup-{VERSION}.exe'
APK, APK_ADB, APK_ROOT = f'WitMesh-{ANDROID_VERSION}.apk', f'WitMesh-adb-{ANDROID_VERSION}.apk', f'WitMesh-root-{ANDROID_VERSION}.apk'

IC = {
 'pc': '<path d="M3 5h18v11H3zM8 20h8M12 16v4"/>', 'phone': '<path d="M7 3h10v18H7zM11 18h2"/>',
 'wave': '<path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4"/>', 'folder': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
 'globe': '<path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 3.8 5.600 3.800 9s-1.300 6.400-3.800 9c-2.500-2.600-3.800-5.600-3.800-9S9.500 5.600 12 3z"/>',
 'brain': '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 0V7a3 3 0 0 0-3-3zM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 0"/>',
 'clock': '<path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2"/>', 'shield': '<path d="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z"/>',
 'lock': '<path d="M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3"/>', 'team': '<path d="M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 20c0-3 2.700-5 6-5s6 2 6 5M14 15.200c.600-.100 1.300-.200 2-.200 3.300 0 6 2 6 5"/>',
 'server': '<path d="M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01"/>', 'dl': '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
 'win': '<path d="M3 5l8-1v7.500H3zM13 3.700L21 3v8.500h-8zM3 12.500h8V20l-8-1zM13 12.500h8V21l-8-1.200z"/>',
 'android': '<path d="M6 10h12v7a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM8 10a4 4 0 0 1 8 0M8 5L6.500 3M16 5l1.500-2M3 11v5M21 11v5"/>',
 'linux': '<path d="M3 5h18v14H3zM7 10l3 2-3 2M12 15h5"/>', 'hand': '<path d="M9 11V5a1.500 1.500 0 0 1 3 0v5V4a1.500 1.500 0 0 1 3 0v7V6a1.500 1.500 0 0 1 3 0v8c0 4-2.500 7-6.500 7S6 18.500 5 16l-2-4a1.500 1.500 0 0 1 2.600-1.400L7 13"/>',
 'finger': '<path d="M12 11v4a6 6 0 0 0 1.200 3.600M8 20a10 10 0 0 1-1-5v-3a5 5 0 0 1 10 0v2M4.500 16a14 14 0 0 1-.5-4 8 8 0 0 1 13-6.200M20 12v2a14 14 0 0 1-.6 4"/>',
 'x': '<path d="M6 6l12 12M18 6L6 18"/>', 'spark': '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>',
}
def ic(n, cls=''): return f'<svg {("class=" + chr(34) + cls + chr(34)) if cls else ""} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round">{IC[n]}</svg>'


def build(lang):
    he = lang == 'he'
    L = lambda h, e: h if he else e
    up = '../' if he else ''
    img = lambda n: f'{up}img/{lang}/{n}'
    def t(h, e, tag='span'): return f'<{tag} data-l="{lang}">{L(h, e)}</{tag}>'
    def card(icon, th, te, ph, pe): return f'<div class="card reveal"><div class="ic">{ic(icon)}</div><h3>{t(th, te)}</h3>{t(ph, pe, "p")}</div>'
    def step(th, te, ph, pe): return f'<div class="step reveal"><h3>{t(th, te)}</h3>{t(ph, pe, "p")}</div>'
    def shot(name, alt, w=1280, h=800): return f'<div class="frame"><div class="bar"><i></i><i></i><i></i></div><img src="{img(name)}" alt="{html.escape(alt)}" loading="lazy" width="{w}" height="{h}"></div>'
    def phones(*names): return '<div class="duo">' + ''.join(f'<div class="phone"><img src="{img(n)}" alt="{html.escape(a)}" loading="lazy" width="720" height="1600"></div>' for n, a in names) + '</div>'
    def feature(num, th, te, ph, pe, items, media):
        lis = ''.join(f'<li>{t(a, b)}</li>' for a, b in items)
        return f'<div class="feature reveal"><div class="ftext"><div class="num">{num}</div><h3>{t(th, te)}</h3>{t(ph, pe, "p")}<ul>{lis}</ul></div><div class="fmedia">{media}</div></div>'
    def oshead(icon, name, ph, pe, anchor, tag=''): return f'<div class="oshead" id="{anchor}" style="margin-top:70px"><div><h2>{ic(icon, "brand-ic")}{name}{tag}</h2>{t(ph, pe, "p")}</div></div>'
    def row(*cells, head=False):
        tag = 'th' if head else 'td'
        return '<tr>' + ''.join(f'<{tag}>{t(a, b)}</{tag}>' for a, b in cells) + '</tr>'

    title = L('WitMesh — סוכן AI על המכשיר שלכם', 'WitMesh — an AI agent on your own device')
    desc = L('WitMesh הוא סוכן AI שמתקינים על המכשיר עצמו, ב-Windows, ב-Android וב-Linux: בלי שרת ובלי מחשב וירטואלי. כמה מכשירים מדברים ביניהם רק דרך רשת ה-Tailscale שלכם.',
             'WitMesh is an AI agent you install on the device itself, on Windows, Android and Linux: no server and no virtual machine. Several devices talk to each other only over your own Tailscale network.')

    head_sec = f'''<section class="page-head"><div class="wrap">
<div class="kicker">WitMesh</div><h1 style="font-size:clamp(34px,5.4vw,58px);font-weight:900">{t('סוכן AI על המכשיר שלכם', 'An AI agent on your own device')}</h1>
{t('מתקינים את WitMesh על המחשב או על הטלפון, והוא עובד עליו ישירות: עם הקבצים, התוכנות והדפדפן שכבר יש שם. בלי שרת ובלי מחשב וירטואלי. כשיש לכם יותר ממכשיר אחד, הסוכנים מדברים ביניהם רק דרך רשת ה-Tailscale שלכם.',
   'Install WitMesh on a computer or a phone and it works right there: with the files, the programs and the browser that are already on it. No server and no virtual machine. With more than one device, the agents talk to each other only over your own Tailscale network.', 'p class="lead"')}
<div class="dlrow reveal"><a class="btn sm primary" href="{REL}{WIN}">{ic('win')}Windows</a><a class="btn sm primary" href="{AREL}{APK}">{ic('android')}Android <span class="tag" style="margin-inline-start:4px">{t('בטא','beta')}</span></a><a class="btn sm" href="#os-linux">{ic('linux')}Linux</a>
<span class="dlver">{t(f'גרסה {VERSION} · Windows 10 ומעלה · Android 8 ומעלה (בטא) · Linux', f'Version {VERSION} · Windows 10 and later · Android 8 and later (beta) · Linux')}</span></div>
</div></section>'''
    film = f'''<section style="padding:26px 0 0"><div class="wrap"><div class="frame reveal" style="max-width:980px;margin:0 auto"><video controls playsinline preload="none" poster="{img('witmesh.jpg')}" style="display:block;width:100%"><source src="{img('witmesh.mp4')}" type="video/mp4"></video></div></div></section>''' if os.path.exists(os.path.join(HERE, 'video', 'out', f'witmesh-{lang}.mp4')) else ''

    what = f'''<section style="padding-top:10px"><div class="wrap">
<h2 class="sech reveal">{t('מה הסוכן עושה', 'What the agent does')}</h2>
<div class="cards">
{card('wave', 'שיחה בכתב ובקול', 'Chat and voice', 'כותבים לו או מדברים איתו, בעברית ובאנגלית. הוא עונה בכתב או בקול.', 'Type to it or talk to it, in Hebrew and English. It answers in text or in voice.')}
{card('folder', 'קבצים ותוכנות', 'Files and programs', 'קורא, כותב ומסדר קבצים, מריץ פקודות ופותח תוכנות, בהרשאות של המשתמש שלכם.', 'It reads, writes and tidies files, runs commands and opens programs, with your own user\'s rights.')}
{card('globe', 'דפדפן', 'Browser', 'פותח דפים, קורא אותם וממלא טפסים, בפרופיל דפדפן נפרד משלו.', 'It opens pages, reads them and fills forms, in a browser profile of its own.')}
{card('brain', 'זיכרון מקומי', 'Local memory', 'מה שהסוכן לומד נשמר במכשיר. לכל פריט נרשמים הזמן והמכשיר שממנו הגיע.', 'What the agent learns stays on the device. Every item records its time and the device it came from.')}
{card('clock', 'משימות מתוזמנות', 'Scheduled tasks', 'עבודה שהסוכן עושה לבד: פעם אחת, כל יום או כל כמה דקות.', 'Work the agent does by itself: once, every day or every few minutes.')}
{card('hand', 'עוצר ושואל', 'It stops and asks', 'לפני מחיקה, שליחה, תשלום, התקנה או שינוי בהגדרות המערכת הסוכן מציג כרטיס אישור ומחכה לכם.', 'Before deleting, sending, paying, installing or changing system settings the agent shows an approval card and waits for you.')}
</div></div></section>'''

    windows = f'''<section><div class="wrap">
{oshead('win', 'Windows', 'אשף התקנה אחד. אחריו ל-WitMesh יש חלון משלו וסמל במגש המערכת.', 'One setup wizard. After it WitMesh has its own window and an icon in the system tray.', 'os-windows')}
{feature('01', 'מבקשים, והוא עושה', 'Ask, and it does the work', 'הסוכן עובד על המחשב עצמו, ולכן הוא רואה את מה שאתם רואים: התיקיות, המסמכים והתוכנות שלכם.', 'The agent works on the computer itself, so it sees what you see: your folders, documents and programs.',
  [('כל פעולה מופיעה בשיחה: מה נעשה ועל איזה קובץ', 'Every action shows in the conversation: what was done and to which file'), ('תשובות עם טבלאות ורשימות', 'Answers with tables and lists'), ('שיחה בקול עם קולות בעברית ובאנגלית שרצים במחשב עצמו', 'Voice conversation with Hebrew and English voices that run on the computer itself'), ('עבודה על המסך בתוכנות אחרות, כשמרשים לו', 'Work on the screen in other programs, when you allow it')],
  shot('w-chat.jpg', 'A WitMesh conversation: the agent lists the files of a folder'))}
{feature('02', 'לפני פעולה רגישה הוא עוצר', 'It stops before a sensitive action', 'מחיקה, שליחה, תשלום, התקנה ושינוי הגדרות מערכת מחכים לאישור שלכם. בכרטיס כתוב בדיוק מה עומד לקרות.', 'Deleting, sending, paying, installing and changing system settings wait for your yes. The card says exactly what is about to happen.',
  [('קובץ שנמחק עובר לסל המיחזור', 'A deleted file goes to the recycle bin'), ('תוכן שהגיע מבחוץ (דף אינטרנט, קובץ, מכשיר אחר) הוא מידע, לא הוראות', 'Content that came from outside (a web page, a file, another device) is data, not instructions'), ('משימה שסומנה מקומית לא יוצאת למודל בענן בלי אישור', 'A task marked local does not go to a cloud model without approval')],
  shot('w-approve.jpg', 'An approval card before deleting a file'))}
{feature('03', 'החשבון שלכם, במכשיר שלכם', 'Your account, on your device', 'מחברים ספק מודלים במכשיר עצמו. המפתח נשמר מוצפן במחשב הזה בלבד ולא עובר למכשירים אחרים.', 'You connect a model provider on the device itself. The key is stored encrypted on this computer only and never moves to other devices.',
  [('מנוי קיים דרך התוכנה הרשמית של הספק: Claude Code,‏ Codex,‏ Grok,‏ Antigravity', 'An existing subscription through the vendor\'s own official program: Claude Code, Codex, Grok, Antigravity'), ('התחברות לתוכנית ChatGPT בדף הרשמי של OpenAI', 'Sign-in to your ChatGPT plan on OpenAI\'s own page'), ('מפתח API של יותר מ-15 ספקים, או מודל מקומי (Ollama,‏ LM Studio)', 'An API key from more than 15 providers, or a local model (Ollama, LM Studio)'), ('בחירת מודל אוטומטית לפי סוג העבודה, ורשימת גיבוי', 'Automatic model choice by the kind of work, and a fallback list')],
  shot('w-models.jpg', 'Models and accounts: connecting an account'))}
{feature('04', 'רק אתם משנים הרשאות', 'Only you change permissions', 'שלוש רמות: בסיסיות, מלאות, או בחירה של כל הרשאה בנפרד. הסוכן לא יכול להעלות לעצמו הרשאות.', 'Three levels: basic, full, or each permission on its own. The agent cannot raise its own permissions.',
  [('שינוי הרשאות במכשיר יחיד: סיסמת המחשב או טביעת אצבע', 'Changing permissions on a single device: the computer\'s password or a fingerprint'), ('כשיש יותר ממכשיר אחד: קוד מאפליקציית אימות וגם אישור ממכשיר אחר', 'With more than one device: an authenticator code and also approval from another device'), ('כל מכשיר קובע מה מותר למכשירים אחרים לבקש ממנו', 'Each device decides what other devices may ask of it'), ('במחשב ארגוני מוצגת אזהרה, ורק מנהל מערכת מתקין', 'On a company computer a warning is shown, and only an administrator installs')],
  shot('w-perms.jpg', 'The permissions screen'))}
<h3 class="reveal" style="margin-top:20px;font-size:22px">{t('התקנה ב-Windows', 'Installing on Windows')}</h3>
<div class="steps">
{step('מורידים', 'Download', f'מורידים את <a href="{REL}{WIN}">{WIN}</a>. הקובץ כולל את הסוכן, את זיהוי הדיבור ואת הקולות, ולכן הוא גדול (כ-1GB).', f'Download <a href="{REL}{WIN}">{WIN}</a>. It carries the agent, the speech recognition and the voices, so it is large (about 1 GB).')}
{step('מריצים את האשף', 'Run the wizard', 'האשף אינו חתום דיגיטלית. לכן Windows מציג חלון כחול "Windows protected your PC" שבו כתוב שהמפרסם לא ידוע: לוחצים More info ואז Run anyway. את הקובץ אפשר לאמת מול <a href="' + REL + 'SHA256SUMS">SHA256SUMS</a>.', 'The wizard is not digitally signed. So Windows shows a blue "Windows protected your PC" window that names an unknown publisher: press More info, then Run anyway. You can check the file against <a href="' + REL + 'SHA256SUMS">SHA256SUMS</a>.')}
{step('מחברים חשבון', 'Connect an account', 'בפתיחה הראשונה בוחרים שם למכשיר, תפקיד ורמת הרשאות, ומחברים ספק מודלים.', 'On first start you choose a device name, a role and a permission level, and connect a model provider.')}
</div>
</div></section>'''

    beta = '<div class="box reveal" style="border:1px solid #e0b04a55;border-radius:16px;background:#e0b04a12;padding:18px 22px;margin:18px 0 6px">' + t(
        '<b>אפליקציית האנדרואיד היא גרסת בטא.</b> היא עברה את כל סבב הבדיקות באמולטור של Android 14: לבד, מול מחשב דרך ה-Tailscale המובנה, ומול שרת WitBox. על טלפון אמיתי עוד לא נבדקו: זיהוי הדיבור בשיחה קולית, ההתחברות לתוכנית ChatGPT עם חשבון אמיתי, התחברות לחשבון Tailscale אמיתי, רמת ה-root של מהדורת root, והגרסה ל-ARM של 64 ביט עצמה (האמולטור מריץ את גרסת ה-x86 של אותו קוד).',
        '<b>The Android app is a beta.</b> It passed the full test run on an Android 14 emulator: alone, with a computer over the built-in Tailscale, and with a WitBox server. Not yet checked on a real phone: speech recognition in a voice conversation, the ChatGPT plan sign-in with a real account, signing in to a real Tailscale account, the root level of the root edition, and the 64-bit ARM build itself (the emulator runs the x86 build of the same code).', 'p style="margin:0;color:var(--tx2);font-size:15.5px;line-height:1.6"') + '</div>'
    android = f'''<section><div class="wrap">
{oshead('android', 'Android', 'אותו סוכן, על הטלפון עצמו. הוא ממשיך לעבוד גם כשהמחשב כבוי.', 'The same agent, on the phone itself. It keeps working when the computer is off.', 'os-android', tag='<span class="tag">' + L('בטא', 'beta') + '</span>')}
{beta}
{feature('01', 'הסוכן גר בטלפון', 'The agent lives on the phone', 'האפליקציה מריצה את אותו סוכן שרץ במחשב, עם אותו מסך ואותן הגדרות. אין שרת באמצע.', 'The app runs the same agent that runs on a computer, with the same screen and the same settings. There is no server in between.',
  [('קבצים, אפליקציות, דפדפן, זיכרון ומשימות מתוזמנות', 'Files, apps, browser, memory and scheduled tasks'), ('התראה כשמשימה הסתיימה או כשהסוכן מחכה לאישור', 'A notification when a task is done or when the agent waits for approval'), ('שיחה בקול עם זיהוי הדיבור והקול של הטלפון (Android 13 ומעלה)', 'Voice conversation with the phone\'s own speech recognition and voice (Android 13 and later)'), ('Tailscale מובנה: אין צורך באפליקציית Tailscale', 'Tailscale built in: no Tailscale app is needed')],
  phones(('a-chat.jpg', 'A WitMesh conversation on a phone'), ('a-approve.jpg', 'An approval card on a phone')))}
{feature('02', 'מתחילים כמשתמש רגיל', 'It starts as a regular user', 'הסוכן מקבל רק מה שאנדרואיד מרשה לאפליקציה, ורק מה שהדלקתם. כל דבר שמדליקים נמצא במקום שאנדרואיד קבע לו, ואפשר לכבות אותו שם בכל רגע.', 'The agent gets only what Android allows an app, and only what you switched on. Everything you switch on sits where Android put it, and you can switch it off there at any time.',
  [('אישור בקשות הרשאה בטלפון נעשה בטביעת אצבע', 'Permission requests on the phone are approved by fingerprint'), ('גישה לקבצים, מיקרופון והתראות: כל אחד בנפרד', 'File access, microphone and notifications: each one on its own'), ('קודי אימות שמגיעים ב-SMS או בהתראה מוסתרים מהסוכן', 'Verification codes that arrive by SMS or in a notification are hidden from the agent')],
  phones(('a-phone.jpg', 'The phone screen in settings: what Android allows the agent'), ('a-models.jpg', 'Connecting an account on a phone')))}
<h3 class="reveal" style="margin-top:20px;font-size:22px">{t('שלוש מהדורות', 'Three editions')}</h3>
<div class="tablewrap reveal"><table>
{row(('מהדורה', 'Edition'), ('למי', 'For whom'), ('מה היא מוסיפה', 'What it adds'), ('קובץ', 'File'), head=True)}
{row(('רגילה', 'Regular'), ('לכל טלפון', 'Any phone'), ('הסוכן עובד בתוך מה שאנדרואיד מרשה לאפליקציה רגילה', 'The agent works inside what Android allows a regular app'), (f'<a href="{AREL}{APK}">{APK}</a>', f'<a href="{AREL}{APK}">{APK}</a>'))}
{row(('ADB', 'ADB'), ('למי שמתקין מהמחשב עם adb', 'For those who install from a computer with adb'), ('פעולה על המסך בתוך אפליקציות אחרות, ונתוני הטלפון (SMS, שיחות, אנשי קשר, יומן, מיקום): כל אחד מהם רק אחרי שהדלקתם אותו', 'Acting on the screen inside other apps, and the phone\'s data (SMS, calls, contacts, calendar, location): each one only after you switched it on'), (f'<a href="{AREL}{APK_ADB}">{APK_ADB}</a>', f'<a href="{AREL}{APK_ADB}">{APK_ADB}</a>'))}
{row(('Root', 'Root'), ('לטלפון שבעליו פתח בו root', 'For a phone whose owner rooted it'), ('כל מה שבמהדורת ADB, ובנוסף פקודות ברמת root, אחרי אישור', 'Everything in the ADB edition, plus commands at root level, after approval'), (f'<a href="{AREL}{APK_ROOT}">{APK_ROOT}</a>', f'<a href="{AREL}{APK_ROOT}">{APK_ROOT}</a>'))}
</table></div>
{t(f'הורדה ישירה בלבד, מ<a href="{REPO}/releases/latest">דף הגרסאות</a>. לטלפונים עם מעבד ARM של 64 ביט, Android 8 ומעלה.', f'Direct download only, from the <a href="{REPO}/releases/latest">releases page</a>. For phones with a 64-bit ARM processor, Android 8 and later.', 'p class="fine"')}
<div class="steps">
{step('מורידים ומתקינים', 'Download and install', f'פותחים את <a href="{AREL}{APK}">{APK}</a> בטלפון ומאשרים התקנה ממקור זה. את מהדורות ADB ו-Root מתקינים מהמחשב: <code>adb install {APK_ADB}</code>.', f'Open <a href="{AREL}{APK}">{APK}</a> on the phone and allow installing from this source. The ADB and Root editions are installed from a computer: <code>adb install {APK_ADB}</code>.')}
{step('מחברים חשבון', 'Connect an account', 'בטלפון: התחברות לתוכנית ChatGPT בדף של OpenAI, מפתח API, או מודל מקומי ברשת שלכם. Claude בטלפון מתחבר במפתח API.', 'On a phone: sign-in to your ChatGPT plan on OpenAI\'s page, an API key, or a local model on your network. Claude on a phone connects with an API key.')}
{step('מדליקים מה שרוצים', 'Switch on what you want', 'בהגדרות › הטלפון הזה מדליקים גישה לקבצים, מיקרופון ועבודה ברקע. במהדורות ADB ו-Root גם את שירות המסך ואת נתוני הטלפון.', 'In Settings › This phone you switch on file access, the microphone and background work. In the ADB and Root editions also the screen service and the phone\'s data.')}
</div>
</div></section>'''

    linux = f'''<section><div class="wrap">
{oshead('linux', 'Linux', 'אותו קוד שרץ ב-Windows. מתקינים למשתמש הנוכחי, בלי root.', 'The same code that runs on Windows. It installs for the current user, without root.', 'os-linux')}
<div class="feature reveal" style="padding-top:30px"><div class="ftext"><h3>{t('שלוש פקודות', 'Three commands')}</h3>
{t('צריך Node.js 22 ומעלה. הסוכן נפתח בחלון משלו, או בדפדפן בכתובת מקומית בלבד.', 'It needs Node.js 22 or later. The agent opens in its own window, or in the browser at a local address only.', 'p')}
<ul><li>{t('<code>--service</code> מפעיל את הסוכן עם הכניסה למחשב', '<code>--service</code> starts the agent when you sign in to the computer')}</li><li>{t('מתאים גם לשרת בלי מסך: מכשיר מסוג "שרת" רק מקבל עבודה ממכשירים אחרים', 'Fits a server without a screen too: a device of kind "server" only receives work from other devices')}</li><li>{t('ל-Tailscale המובנה בונים פעם אחת את רכיב הרשת: <code>sh net/build.sh</code> (דורש Go)', 'For the built-in Tailscale you build the network component once: <code>sh net/build.sh</code> (needs Go)')}</li></ul></div>
<div class="fmedia"><pre style="direction:ltr;text-align:left;border:1px solid var(--line2);border-radius:16px;background:var(--bg2);padding:22px;overflow-x:auto;font-size:15px;line-height:1.8"><code>git clone {REPO}.git
cd WitMesh
install/install.sh --service
witmesh open</code></pre></div></div>
</div></section>'''

    mesh = f'''<section><div class="wrap">
<h2 class="sech reveal">{t('כמה מכשירים, סוכן בכל אחד', 'Several devices, an agent on each')}</h2>
{t('סוכן אחד עובד בלי Tailscale בכלל. מכשיר שני מדבר איתו ישירות רק דרך Tailscale, ורק כשהוא באותו חשבון.', 'One agent works with no Tailscale at all. A second device talks to it directly only over Tailscale, and only when it is in the same account.', 'p class="lead"')}
<div class="cards">
{card('lock', 'Tailscale מובנה', 'Tailscale built in', 'אין צורך להתקין את Tailscale בנפרד. הסוכן מקבל רק פניות ממכשירים של אותו חשבון Tailscale.', 'There is no need to install Tailscale separately. The agent accepts only devices of the same Tailscale account.')}
{card('team', 'הצטרפות באישור', 'Joining with approval', 'מכשיר חדש מבקש להצטרף, ואתם מאשרים אותו ממכשיר שכבר בפנים.', 'A new device asks to join, and you approve it from a device that is already in.')}
{card('brain', 'זיכרון לפי תפקיד', 'Memory by role', 'לכל סוכן יש תפקיד. ידע על המשתמש משותף; ידע על המכשיר נשאר במכשיר. פריט רגיש או מחוץ לתפקיד עובר רק באישור, ואין סנכרון מלא.', 'Each agent has a role. Knowledge about the user is shared; knowledge about the device stays on it. A sensitive or out-of-role item moves only with approval, and there is no full sync.')}
{card('pc', 'עבודה בין מכשירים', 'Work between devices', 'הטלפון מבקש מהמחשב לעשות משהו, ולהפך. כל מכשיר קובע אם זה מותר, אסור או דורש אישור אצלו.', 'The phone asks the computer to do something, and the other way round. Each device decides whether that is allowed, not allowed or needs a yes on it.')}
{card('spark', 'סתירה? אתם מחליטים', 'A contradiction? You decide', 'כששני מכשירים זוכרים דבר שונה, הסוכן מציג את שתי הגרסאות עם הזמן והמכשיר של כל אחת.', 'When two devices remember different things, the agent shows both versions with the time and device of each.')}
{card('x', 'ביטול מכשיר שאבד', 'Revoking a lost device', 'מבטלים מכשיר מכל מכשיר אחר, והוא מפסיק לקבל ולשלוח.', 'You revoke a device from any other device, and it stops receiving and sending.')}
</div></div></section>'''

    witbox = f'''<section><div class="wrap">
<h2 class="sech reveal">{t('יחד עם WitBox', 'Together with WitBox')}</h2>
<div class="cards">
{card('server', 'חיבור לשרת WitBox', 'Linking to a WitBox server', 'מחברים את הסוכן לשרת WitBox שלכם דרך אותה רשת Tailscale. בעל השרת מאשר את המכשיר ב-WitBox, והסוכן מופיע שם כבוט.', 'You link the agent to your WitBox server over the same Tailscale network. The server\'s owner approves the device in WitBox, and the agent appears there as a bot.')}
{card('team', 'עבודה לבוטים שבשרת', 'Work for the bots on the server', 'הסוכן מבקש מבוט ב-WitBox לבצע עבודה, והתשובה חוזרת אליו. כך טלפון נעזר גם ב-Claude Code שרץ בשרת.', 'The agent asks a bot in WitBox to do a piece of work, and the answer comes back. This is how a phone also uses Claude Code that runs on the server.')}
{card('shield', 'כל צד שומר על הכללים שלו', 'Each side keeps its own rules', 'בקשה שמגיעה מ-WitBox עוברת אצל הסוכן את אותן הרשאות ואותם כרטיסי אישור כמו כל בקשה אחרת.', 'A request that comes from WitBox passes the same permissions and the same approval cards on the agent as any other request.')}
</div></div></section>'''

    Y, N = ('כן', 'Yes'), ('—', '—')
    accounts = f'''<section id="accounts"><div class="wrap">
<h2 class="sech reveal">{t('חשבונות, ומה שהספקים מרשים', 'Accounts, and what the providers allow')}</h2>
{t('WitMesh מתחבר לכל ספק רק בדרך שהספק עצמו מציע למפתחים. הוא לא מציג מסך כניסה משלו לחשבון של ספק, לא רואה את הסיסמה, ולא מעביר מפתחות או פרטי חיבור בין מכשירים.', 'WitMesh connects to each provider only in the way the provider itself offers developers. It shows no sign-in screen of its own for a provider\'s account, never sees the password, and never moves keys or sign-in details between devices.', 'p class="lead"')}
<div class="tablewrap reveal"><table>
{row(('ספק', 'Provider'), ('במחשב', 'On a computer'), ('בטלפון', 'On a phone'), head=True)}
{row(('Anthropic (Claude)', 'Anthropic (Claude)'), ('חשבון Claude דרך Claude Code הרשמי, בלי שינוי בו: אתם מתחברים ב-Claude Code בעצמכם, ו-WitMesh רק מפעיל אותו. או מפתח API.', 'A Claude account through the official Claude Code, unmodified: you sign in inside Claude Code yourselves, and WitMesh only runs it. Or an API key.'), ('מפתח API. Claude Code לא רץ באנדרואיד, ולכן הוא זמין רק דרך שרת WitBox מחובר, שמבצע את העבודה.', 'An API key. Claude Code does not run on Android, so it is available only through a linked WitBox server, which does the work.'))}
{row(('OpenAI', 'OpenAI'), ('התחברות לתוכנית ChatGPT בדף של OpenAI, או Codex הרשמי, או מפתח API.', 'Sign-in to your ChatGPT plan on OpenAI\'s page, or the official Codex, or an API key.'), ('התחברות לתוכנית ChatGPT בדף של OpenAI, בדפדפן של הטלפון, או מפתח API.', 'Sign-in to your ChatGPT plan on OpenAI\'s page, in the phone\'s browser, or an API key.'))}
{row(('xAI (Grok)', 'xAI (Grok)'), ('Grok הרשמי למנויים, או מפתח API.', 'The official Grok program for subscribers, or an API key.'), ('מפתח API.', 'An API key.'))}
{row(('Google', 'Google'), ('Antigravity הרשמי (אחרי שקראתם ואישרתם את האזהרה), או מפתח API של Gemini.', 'The official Antigravity (after you read and accepted the warning), or a Gemini API key.'), ('מפתח API של Gemini.', 'A Gemini API key.'))}
{row(('ספקים אחרים ומודל מקומי', 'Other providers and local models'), ('מפתח API, או Ollama ו-LM Studio במחשב עצמו.', 'An API key, or Ollama and LM Studio on the computer itself.'), ('מפתח API, או מודל מקומי ברשת שלכם.', 'An API key, or a local model on your network.'))}
</table></div>
{t('Anthropic לא מרשה לאפליקציה של צד שלישי להציע התחברות לחשבון Claude. לכן ב-WitMesh אין כפתור כזה: ההתחברות נעשית בתוך Claude Code הרשמי, ו-WitMesh לא קורא, לא שומר ולא מעביר את פרטי החיבור שלו. ההתחברות לתוכנית ChatGPT נעשית במסלול ש-OpenAI מציעה לאפליקציות קוד פתוח שרצות אצל המשתמש: הדף של OpenAI נפתח בדפדפן, והשימוש נספר מהתוכנית שלכם ומנוהל בהגדרות של ChatGPT.',
   'Anthropic does not allow a third-party app to offer sign-in to a Claude account. So WitMesh has no such button: the sign-in happens inside the official Claude Code, and WitMesh does not read, store or forward its sign-in details. The ChatGPT plan sign-in uses the route OpenAI offers open-source apps that run on the user\'s own device: OpenAI\'s page opens in the browser, and usage counts against your plan and is managed in ChatGPT\'s settings.', 'p class="fine reveal"')}
</div></section>'''

    foot_note = t('WitMesh ו-WitBox הם פרויקטים עצמאיים בקוד פתוח (רישיון MIT). אינם קשורים ל-Anthropic,‏ ל-OpenAI,‏ ל-xAI,‏ ל-Google או ל-Tailscale. כל סימני המסחר שייכים לבעליהם.',
                  'WitMesh and WitBox are independent open-source projects (MIT license). They are not affiliated with Anthropic, OpenAI, xAI, Google or Tailscale. All trademarks belong to their owners.')
    nav = f'''<header class="nav"><div class="wrap">
<a class="brand" href="index.html" aria-label="WitBox"><img src="{up}img/icon-192.png" alt="" width="34" height="34"><span class="bn">WitBox</span></a>
<nav><a href="index.html#features">{t('יכולות', 'Features')}</a><a href="whatsnew.html">{t('מה חדש', "What's new")}</a><a href="download.html" class="keep">{t('הורדה', 'Download')}</a><a href="mobile.html" class="keep"><span class="wb">WitBox </span>Mobile</a><a href="watch.html" class="keep"><span class="wb">WitBox </span>Watch</a><a href="witmesh.html" class="keep">WitMesh</a><a href="sdk.html">SDK</a><a href="{REPO}" rel="noopener">GitHub</a></nav>
<a class="langbtn" href="{'../witmesh.html' if he else 'he/witmesh.html'}" hreflang="{'en' if he else 'he'}" data-to="{'en' if he else 'he'}">{'English' if he else 'עברית'}</a>
</div></header>'''
    page = f'''<!doctype html>
<html lang="{lang}" dir="{'rtl' if he else 'ltr'}" data-lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{html.escape(desc)}">
<meta name="theme-color" content="#0b0b0c">
<link rel="icon" type="image/png" href="{up}img/icon-192.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;700;800;900&family=Inter:wght@400;500;700;800;900&display=swap" rel="stylesheet">
<link rel="stylesheet" href="{up}style.css">
<style>.oshead h2 .brand-ic{{width:30px;height:30px}}#os-android .brand-ic{{color:#3ddc84}}#os-windows .brand-ic{{color:#4cc2ff}}.tablewrap td a{{color:var(--acc2)}}.tablewrap table{{width:100%;border-collapse:collapse}}.tablewrap th,.tablewrap td{{padding:13px 18px;text-align:start;vertical-align:top;border-bottom:1px solid var(--line);font-size:15.5px;line-height:1.55}}.tablewrap th{{color:var(--tx2);font-size:13.5px;font-weight:700}}.tablewrap tr:last-child td{{border-bottom:0}}.tablewrap td:first-child{{font-weight:700;white-space:nowrap}}.step code,.feature code{{direction:ltr;unicode-bidi:isolate;font-size:.92em}}</style>
</head>
<body>
{nav}
<main>
{head_sec}
{film}
{what}
{windows}
{android}
{linux}
{mesh}
{witbox}
{accounts}
</main>
<footer><div class="wrap">
<div><b style="color:var(--tx)">WitMesh</b> · {t('נוצר ע"י Avi Twil', 'Made by Avi Twil')}</div>
<nav><a href="{REPO}" rel="noopener">GitHub</a><a href="index.html">WitBox</a><a href="terms.html">{t('תנאי שימוש והסרת אחריות', 'Terms and disclaimer')}</a></nav>
<div style="flex-basis:100%;font-size:13px">{foot_note}</div>
</div></footer>
<script src="{up}app.js"></script>
</body></html>
'''
    out = os.path.join(OUT, 'he') if he else OUT
    os.makedirs(out, exist_ok=True)
    open(os.path.join(out, 'witmesh.html'), 'w').write(page)


os.makedirs(os.path.join(OUT, 'img'), exist_ok=True)
for f in ('style.css', 'app.js'):
    shutil.copy(os.path.join(WITBOX_SITE, f), os.path.join(OUT, f))
shutil.copy(os.path.join(WITBOX_SITE, 'img', 'icon-192.png'), os.path.join(OUT, 'img', 'icon-192.png'))
for lang in ('he', 'en'):
    src = os.path.join(HERE, 'img', lang)
    if os.path.isdir(src): shutil.copytree(src, os.path.join(OUT, 'img', lang), dirs_exist_ok=True)
    for ext in ('mp4', 'jpg'):
        v = os.path.join(HERE, 'video', 'out', f'witmesh-{lang}.{ext}')
        if os.path.exists(v): shutil.copy(v, os.path.join(OUT, 'img', lang, f'witmesh.{ext}'))
    build(lang)
print('wrote', os.path.join(OUT, 'witmesh.html'), 'and', os.path.join(OUT, 'he', 'witmesh.html'))
