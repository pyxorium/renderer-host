# The Clips player on a plain page (player.js; claude/renderer-host-module-plan.md, step 2), end to end: a page that isn't
# Raku plays video records through the real Clips tile (renderer-tiles' video/tile/, test-pinned) and a replica of the
# tile loading server, with one tile loader and one resolver for the whole page. Checked: the caption line and its Raku
# link (RH12); an unsigned video plays, unmarked; a signed one: each piece's signature checked (blue), Clips told who,
# Credits' box; the same pieces in a record dated before the key was listed (pink-red, still plays); the signer's PLC
# history read once for the page; a link from Credits: the plain link box with the owner's words, Cancel opens nothing,
# Open opens the address; an address that isn't a video, and one with no record; no errors.
#
# Usage: python3 test/browser/check_player.py <work folder> <tiles-loading-server folder> <renderer-tiles folder>
#          <video folder> <signed video folder> <PLC history json> <node_modules with @dasl/tile-loader>
#   (<video folder>, <signed video folder>: video-tracks' videos\<name> after make-media; the history: the signer's audit
#   log, e.g. Raku's test\fixtures\s2pa\thunderbirdwine-audit.json; needs Playwright with Chromium, esbuild, and port 80
#   free for the loader replica)
import base64, hashlib, json, os, re, shutil, subprocess, sys, threading, time
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from playwright.sync_api import sync_playwright

W = Path(sys.argv[1]).resolve(); W.mkdir(parents=True, exist_ok=True)
LOADING_SERVER = Path(sys.argv[2]).resolve()
RENDERER_TILES = Path(sys.argv[3]).resolve()
MEDIA = Path(sys.argv[4]).resolve()
SIGNED_MEDIA = Path(sys.argv[5]).resolve()
AUDIT = json.loads(Path(sys.argv[6]).read_text())
NODE_MODULES = Path(sys.argv[7]).resolve()
HERE = Path(__file__).resolve().parent
PKG = HERE.parents[1]
OUT = W / 'shots'; OUT.mkdir(exist_ok=True)
PAGE = 'http://127.0.0.1:5190/'
LOADER = 'http://load.tiles.lex.localhost/.well-known/web-tiles/'
PDS = 'https://pds.fakepds.net'
A = 'did:plc:6vxjigxrqizmbo56gojxico3'; A_HANDLE = 'thunderbird.cafe'
P = 'did:plc:rqbqpaaluty5v47jwciowpik'; P_HANDLE = 'pyxorium.com'
T = 'did:plc:joer5rzmwgec3dkr4srfmq45'; T_HANDLE = 'thunderbirdwine.bsky.social'
TILE = 'ing.dasl.masl'; VIDEO = 'cafe.thunderbird.video.track'

def raw_cid(data):
    mh = bytes([0x01, 0x55, 0x12, 0x20]) + hashlib.sha256(data).digest()
    return 'b' + base64.b32encode(mh).decode().lower().rstrip('=')
blobs = {}
def blob(data, ctype):
    c = raw_cid(data); blobs[c] = data
    return {'$type': 'blob', 'ref': {'$link': c}, 'mimeType': ctype, 'size': len(data)}
def res(data, ctype): return {'src': blob(data, ctype), 'content-type': ctype}
TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png'}

# ---- Clips, from renderer-tiles, under a test record pinned by a test CID ----
VR_RKEY, VR_CID = '3n3cvideostest', 'bafyreivideosrenderertestpinaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
vdir = RENDERER_TILES / 'video' / 'tile'
vres = {('/' if f == 'index.html' else f'/{f}'): res((vdir / f).read_bytes(), TYPES[Path(f).suffix]) for f in ['index.html', 'video.css', 'video.js', 'view.js', 'cid.js', 'icon.png', 'banner.png']}
records = {(A, TILE, VR_RKEY): (VR_CID, {'$type': TILE, 'tile': {'name': 'Clips', 'description': 'Plays a video.', 'resources': vres, 'sizing': {'width': 960, 'height': 540}}, 'createdAt': '2026-11-28T12:00:00Z'})}

def video_record(folder, created):
    index = json.loads((folder / 'media' / 'index.json').read_text())
    meta = json.loads((folder / 'video.json').read_text())['record']
    rd = lambda rel: (folder / rel).read_bytes()
    return {'$type': VIDEO, **meta, 'durationMs': round(index['duration'] * 1000), 'width': 1280, 'height': 720, 'format': 'muxl',
        'muxl': {'index': blob(rd('media/index.json'), 'application/json'), 'header': blob(rd(index['header']['path']), 'video/mp4'),
                 'flat': {'cid': index['flat']['cid'], 'size': index['flat']['bytes']},
                 'tracks': [{'kind': t['kind'], 'codec': t['codec'], 'init': blob(rd(t['init']['path']), 'video/mp4'),
                             'segments': [blob(rd(s['path']), 'application/octet-stream') for s in t['segments']]} for t in index['tracks']]},
        'poster': blob(rd('poster.jpg'), 'image/jpeg'), 'imageBlob': blob(rd('card.jpg'), 'image/jpeg'), 'createdAt': created}
concert = video_record(MEDIA, '2026-11-28T20:00:00.000Z')
signed = video_record(SIGNED_MEDIA, '2026-12-01T18:00:00.000Z')
records[(P, VIDEO, 'concert')] = ('bafyreiconcertrecordaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', concert)
records[(P, VIDEO, 'signed')] = ('bafyreisignedvideorecordaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', signed)
records[(P, VIDEO, 'early')] = ('bafyreiearlyvideorecordaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', {**signed, 'createdAt': '2026-11-30T12:00:00.000Z'})
calls = []

# ---- the page: four players sharing one loader, one resolver, one file store ----
site = W / 'site'; site.mkdir(exist_ok=True)
entry = W / 'entry.js'
entry.write_text(f'''import {{ TileMothership, Tile }} from '@dasl/tile-loader';
import {{ addClipsLoader, mountClipsPlayer, createResolver, createFileStore }} from '{PKG / 'src' / 'index.js'}';
const pin = {{ name: 'Clips', uri: 'at://{A}/{TILE}/{VR_RKEY}', cid: '{VR_CID}' }};
const mothership = new TileMothership({{ loadDomain: 'load.tiles.lex.localhost' }});
mothership.getLoadSource = () => '{LOADER}';
mothership.init();
const resolver = createResolver();
addClipsLoader(mothership, {{ Tile, resolver, pin }});
const files = createFileStore();
window.__opened = [];
window.open = (url) => {{ window.__opened.push(url); return null; }};
window.__players = {{}};
for (const el of document.querySelectorAll('[data-video]')) window.__players[el.id] = mountClipsPlayer(el, {{ uri: el.dataset.video, mothership, resolver, files, pin, hostName: 'thunderbird.cafe' }});
''')
(site / 'index.html').write_text(f'''<!doctype html><meta charset=utf-8><title>Clips player check</title>
<style>body {{ font-family: sans-serif; max-width: 760px; margin: 1em auto; }}</style>
<h1>Clips on a plain page</h1>
<div id=concert data-video="at://{P_HANDLE}/{VIDEO}/concert"></div>
<div id=signed data-video="at://{P}/{VIDEO}/signed"></div>
<div id=early data-video="at://{P}/{VIDEO}/early"></div>
<div id=notvideo data-video="at://{P}/app.bsky.feed.post/3n3l5fd7d4csk"></div>
<div id=missing data-video="at://{P}/{VIDEO}/gone"></div>
<script type=module src=./bundle.js></script>''')
esbuild = shutil.which('esbuild') or '/opt/npm-tools/node_modules/.bin/esbuild'
subprocess.run([esbuild, str(entry), '--bundle', '--format=esm', f'--outfile={site / "bundle.js"}', '--log-level=error'],
               check=True, env={**os.environ, 'NODE_PATH': f'{NODE_MODULES}:{PKG / "node_modules"}:/opt/npm-tools/node_modules'})
httpd = ThreadingHTTPServer(('127.0.0.1', 5190), partial(SimpleHTTPRequestHandler, directory=str(site)))
threading.Thread(target=httpd.serve_forever, daemon=True).start()
replica = subprocess.Popen(['node', str(HERE / 'loader-replica.mjs'), str(LOADING_SERVER)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
time.sleep(1.2)

def route(r):
    url = r.request.url
    calls.append(url)
    u = urlparse(url); q = {k: v[0] for k, v in parse_qs(u.query).items()}
    cors = {'access-control-allow-origin': '*'}
    def js(obj, status=200): r.fulfill(status=status, headers={**cors, 'content-type': 'application/json'}, body=json.dumps(obj))
    if u.hostname == 'plc.directory':
        did = u.path.strip('/')
        if did == f'{T}/log/audit': return js(AUDIT)
        handle = {A: A_HANDLE, P: P_HANDLE, T: T_HANDLE}.get(did)
        if not handle: return js({'message': 'not found'}, 404)
        return js({'id': did, 'alsoKnownAs': [f'at://{handle}'], 'service': [{'id': '#atproto_pds', 'type': 'AtprotoPersonalDataServer', 'serviceEndpoint': PDS}]})
    if u.hostname == 'public.api.bsky.app' and u.path.endswith('resolveHandle'):
        did = {A_HANDLE: A, P_HANDLE: P, T_HANDLE: T}.get(q.get('handle'))
        return js({'did': did}) if did else js({'error': 'InvalidRequest'}, 400)
    if u.hostname == 'pds.fakepds.net':
        if u.path.endswith('getRecord'):
            key = (q.get('repo'), q.get('collection'), q.get('rkey'))
            got = records.get(key)
            if not got: return js({'error': 'RecordNotFound'}, 400)
            return js({'uri': f"at://{key[0]}/{key[1]}/{key[2]}", 'cid': got[0], 'value': got[1]})
        if u.path.endswith('getBlob'):
            bb = blobs.get(q.get('cid'))
            if bb is None: return r.fulfill(status=404, headers=cors, body='')
            return r.fulfill(status=200, headers={**cors, 'content-type': 'application/octet-stream'}, body=bb)
    r.fulfill(status=404, headers=cors, body='')

results = []
def check(name, cond, detail=''):
    results.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + (f'  [{detail}]' if detail and not cond else ''), flush=True)
POKE = {'page': None}
def wait_for(fn, timeout=10.0, step=0.1):
    # Waits by calling Playwright (a plain sleep would hold back the route handlers that answer the page's requests).
    end = time.time() + timeout
    while time.time() < end:
        try:
            v = fn()
            if v: return v
        except Exception: pass
        try:
            if POKE['page']: POKE['page'].wait_for_timeout(step * 1000)
            else: time.sleep(step)
        except Exception: time.sleep(step)
    return None

try:
    with sync_playwright() as pw:
        b = pw.chromium.launch(args=['--host-resolver-rules=MAP *.localhost 127.0.0.1', '--autoplay-policy=no-user-gesture-required'])
        ctx = b.new_context(viewport={'width': 900, 'height': 1100})
        ctx.route(re.compile(r'^https://(plc\.directory|public\.api\.bsky\.app|pds\.fakepds\.net)/'), route)
        page = ctx.new_page()
        console = []
        page.on('console', lambda m: console.append((m.type, m.text, (m.location or {}).get('url'))) if m.type == 'error' else None)
        page.on('pageerror', lambda e: console.append(('pageerror', str(e))))
        POKE['page'] = page
        page.goto(PAGE)
        def inner(host):
            for f in page.frames:
                if re.match(r'http://[a-z]{20}\.tiles\.lex\.localhost/$', f.url) and f.parent_frame and f.parent_frame.parent_frame == page.main_frame:
                    try:
                        if f.parent_frame.frame_element().evaluate(f'e => !!e.closest("#{host}")'): return f
                    except Exception: pass
            return None
        def ev(host, js):
            f = inner(host)
            return f.evaluate(js) if f else None
        title = lambda host: ev(host, "document.querySelector('.titlebox b')?.textContent") or ''

        # 1. the players and the page's line under each
        check('1. the concert plays here in Clips (the record handed over)', wait_for(lambda: title('concert') == concert['title'], 25), title('concert'))
        check('...the signed video too, on the same page', wait_for(lambda: title('signed') == signed['title'], 25))
        cap = page.inner_text('#concert .rh-caption').strip()
        check('...the caption line in the owner\'s words (RH12)', cap == '✓ Record played here via Clips, an embedded web tile. Open the record in Raku ↗', cap)
        href = page.get_attribute('#concert .rh-caption a', 'href')
        check('...its Raku link opens the record\'s address as written, in a new tab',
              href == 'https://raku.lexicographer.space/#t=at%3A%2F%2Fpyxorium.com%2Fcafe.thunderbird.video.track%2Fconcert&a=0' and page.get_attribute('#concert .rh-caption a', 'target') == '_blank', href)
        check('...the loading words gone', page.eval_on_selector('#concert .rh-status', 'e => e.hidden'))

        # 2. the unsigned concert
        ev('concert', "document.querySelector('.big').click()")
        check('2. ▶: the concert plays, its pieces fetched and checked by the page', wait_for(lambda: (ev('concert', "document.getElementById('video').currentTime") or 0) > 2.5, 25))
        check('...each second lit once checked', ev('concert', "[...document.querySelectorAll('.cell')].slice(0, 2).every(c => c.classList.contains('ok'))"))
        check('...unsigned: no signature marks, nothing in Credits', ev('concert', "document.querySelector('.sigs').hidden && document.querySelector('.sheet .signed').hidden && window.__videos.marks === null"))
        ev('concert', "document.getElementById('video').pause()")
        page.screenshot(path=str(OUT / 'player-concert.png'), full_page=True)

        # 3. the signed video
        ev('signed', "document.querySelector('.big').click()")
        check('3. the signed video: the first seconds marked signed (blue), by the page\'s check of each piece',
              wait_for(lambda: ev('signed', "[...document.querySelectorAll('.sig')].slice(0, 3).every(c => c.classList.contains('yes'))"), 25),
              str(ev('signed', "[...document.querySelectorAll('.sig')].slice(0, 6).map(c => c.className)")))
        signer = json.loads(ev('signed', "JSON.stringify(window.__videos.signer)") or '{}')
        check('...Clips was told who: thunderbirdwine.bsky.social, its key #s2pa', signer.get('by') == T and signer.get('handle') == T_HANDLE and signer.get('key') == 's2pa', str(signer))
        ev('signed', "document.querySelectorAll('.bar .ctl')[3].click()")
        box = ev('signed', "document.querySelector('.sheet .signed').innerText.replace(/\\s+/g, ' ')") or ''
        check('...Credits: "✓ Signed by thunderbirdwine.bsky.social: … seconds checked"', box.startswith('✓ Signed by thunderbirdwine.bsky.social: ') and 'seconds checked' in box, box)
        check('...checked by the page, by its own name: "checked by thunderbird.cafe as it arrives" (RH13, RH14)', 'checked by thunderbird.cafe as it arrives' in box, box)
        page.screenshot(path=str(OUT / 'player-signed-credits.png'), full_page=True)

        # 4. a link from Credits: the plain link box
        n_open = len(page.evaluate('window.__opened'))
        ev('signed', "document.querySelectorAll('.sheet .links button')[0].click()")
        lb = wait_for(lambda: page.query_selector('.rh-linkbox'), 5)
        ask = page.inner_text('.rh-linkbox .rh-ask') if lb else ''
        url0 = signed['links'][0]['url']
        check('4. a link from Credits: the plain link box, in the owner\'s words', ask == f"This video asks to open a link from its record: {signed['links'][0]['label']}", ask)
        check('...with the full address', lb and page.inner_text('.rh-linkbox .rh-url') == url0)
        page.screenshot(path=str(OUT / 'player-link-box.png'))
        page.click('.rh-linkbox .rh-cancel')
        check('...Cancel: the box goes, nothing opened', wait_for(lambda: not page.query_selector('.rh-linkbox'), 3) and len(page.evaluate('window.__opened')) == n_open)
        page.wait_for_timeout(1100)   # the gate: one request a second
        ev('signed', "document.querySelectorAll('.sheet .links button')[0].click()")
        wait_for(lambda: page.query_selector('.rh-linkbox'), 5)
        page.click('.rh-linkbox .rh-open')
        check('...Open: the record\'s address opened, in a new tab', wait_for(lambda: page.evaluate('window.__opened') == [url0], 3), str(page.evaluate('window.__opened')))
        ev('signed', "document.querySelectorAll('.bar .ctl')[3].click()")
        ev('signed', "document.getElementById('video').pause()")

        # 5. the same pieces, dated before the key
        ev('early', "document.querySelector('.big').click()")
        check('5. the same pieces in a record dated before the key was listed: not signed (pink-red)',
              wait_for(lambda: ev('early', "[...document.querySelectorAll('.sig')].slice(0, 3).every(c => c.classList.contains('no'))"), 25))
        check('...and it still plays (S9)', wait_for(lambda: (ev('early', "document.getElementById('video').currentTime") or 0) > 2, 15))
        audits = [c for c in calls if c.endswith('/log/audit')]
        check('...the signer\'s PLC history read once for the whole page', len(audits) == 1, str(audits))
        ev('early', "document.getElementById('video').pause()")

        # 6. addresses that don't play
        check('6. an address that isn\'t a video: said so, no frame', wait_for(lambda: page.inner_text('#notvideo .rh-status') == "This address isn't a video record.", 5) and not page.query_selector('#notvideo iframe'))
        check('...a video with no record: said so, with Try again', wait_for(lambda: "Couldn't find this video." in page.inner_text('#missing .rh-status'), 10) and page.query_selector('#missing .rh-status button'))
        check('...neither shows the caption', page.eval_on_selector('#notvideo .rh-caption', 'e => e.hidden') and page.eval_on_selector('#missing .rh-caption', 'e => e.hidden'))
        page.screenshot(path=str(OUT / 'player-page.png'), full_page=True)

        STANDINS = ('https://pds.fakepds.net/', 'https://plc.directory/')
        errors = [c for c in console if not (c[1].startswith('Failed to load resource') and str(c[2] if len(c) > 2 else '').startswith(STANDINS)) and "directive 'form-src'" not in c[1]]
        check('no errors on the page (besides the stand-in server\'s "no such record")', not errors, str(errors[:3]))
        b.close()
finally:
    replica.terminate(); httpd.shutdown()

passed = sum(1 for _, ok in results if ok)
print(f'\n{passed} passed, {len(results) - passed} failed')
sys.exit(0 if passed == len(results) else 1)
