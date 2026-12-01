#!/usr/bin/env python3
"""Generate the lord's Japanese voice clips through the public VOICEVOX TTS API.

API: https://api.tts.quest/v3/voicevox/synthesis  (no key; the free tier is rate limited,
so requests are spaced and retried with backoff).

The lord uses one character in two styles so the voice identity stays the same:
  11 = 玄野武宏（ノーマル）  /  40 = 玄野武宏（ツンギレ, angry lines）
"""
import json, time, urllib.parse, urllib.request, hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'assets' / 'audio' / 'voice' / 'ja'
OUT.mkdir(parents=True, exist_ok=True)
API = 'https://api.tts.quest/v3/voicevox/synthesis'

# key: (text, speaker, speedScale)
CLIPS = {
    'start':        ('はじめるぞ！', 11, 1.0),
    'chant-full':   ('だるまさんがころんだ', 11, 0.95),
    'syl-da':       ('だ', 11, 0.95),
    'syl-ru':       ('る', 11, 0.95),
    'syl-ma':       ('ま', 11, 0.95),
    'syl-sa':       ('さ', 11, 0.95),
    'syl-n':        ('ん', 11, 0.95),
    'syl-ga':       ('が', 11, 0.95),
    'syl-ko':       ('こ', 11, 0.95),
    'syl-ro':       ('ろ', 11, 0.95),
    'turn':         ('みーつけた！', 11, 1.05),
    'caught':       ('こら、待てー！', 40, 1.05),
    'escaped':      ('くそっ、逃げられたか！', 40, 1.0),
    'angry':        ('おのれ、もう許さぬぞ！', 40, 1.05),
    'laugh':        ('わっはっは！', 11, 1.1),
    'found-treasure': ('おお、わしの宝物が！', 11, 1.05),
    'suspicious':   ('おや？', 11, 1.0),
    'come-again':   ('また来たか！', 11, 1.05),
    'defeat':       ('ぐぬぬ…', 11, 0.95),
}

def fetch(key, text, speaker, speed, tries=6):
    q = urllib.parse.urlencode({'text': text, 'speaker': speaker, 'speedScale': speed, 'pitchScale': -0.02})
    url = f'{API}?{q}'
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                data = json.loads(r.read())
            if not data.get('success'):
                raise RuntimeError(data.get('errorMessage'))
            break
        except Exception as e:
            msg = str(e)
            wait = 6 + attempt * 6
            print(f'  retry {key} ({msg[:60]}) in {wait}s', flush=True)
            time.sleep(wait)
    else:
        raise RuntimeError('failed: ' + key)
    status_url = data['audioStatusUrl']
    for _ in range(40):
        with urllib.request.urlopen(status_url, timeout=30) as r:
            st = json.loads(r.read())
        if st.get('status') == 'success':
            break
        time.sleep(1)
    with urllib.request.urlopen(data['mp3DownloadUrl'], timeout=60) as r:
        blob = r.read()
    assert blob[:3] == b'ID3' or blob[:2] == b'\xff\xfb', 'not an mp3'
    dest = OUT / f'{key}.mp3'
    dest.write_bytes(blob)
    return key, data.get('speakerName'), len(blob), hashlib.sha256(blob).hexdigest()[:12]

def main():
    manifest = {}
    for i, (key, (text, speaker, speed)) in enumerate(CLIPS.items()):
        if (OUT / f'{key}.mp3').exists():
            print('skip', key, flush=True); continue
        k, name, size, sha = fetch(key, text, speaker, speed)
        manifest[key] = {'text': text, 'speaker': speaker, 'bytes': size, 'sha256': sha}
        print(f'{k} {name} {size}B', flush=True)
        time.sleep(7)
    mpath = OUT / 'manifest.json'
    old = json.loads(mpath.read_text()) if mpath.exists() else {}
    old.update(manifest)
    mpath.write_text(json.dumps(old, ensure_ascii=False, indent=1))

if __name__ == '__main__':
    main()
