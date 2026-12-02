#!/usr/bin/env python3
"""v0.3.0 voices: the kunoichi's and the monk's short calls (VOICEVOX public API).

Speaker 8  = 春日部つむぎ（ノーマル）  — the kunoichi (bright, young)
Speaker 12 = 白上虎太郎（ふつう）      — the monk (boyish, cheeky)
Speaker 11/40 = 玄野武宏               — the lord (unchanged, see gen_voice.py)

Clips are only generated when missing, so rerunning is cheap.
"""
import json, time
from pathlib import Path
from gen_voice import fetch, OUT

CLIPS = {
    'kuno-stir':  ('ん？', 8, 1.05),
    'kuno-turn':  ('見つけたわよ！', 8, 1.06),
    'kuno-clear': ('巻物、いただき！', 8, 1.05),
    'kuno-start': ('いくわよ！', 8, 1.06),
    'monk-stir':  ('む？', 12, 1.0),
    'monk-turn':  ('見ておったぞ！', 12, 1.02),
    'monk-clear': ('うまかったのう', 12, 1.0),
    'monk-start': ('はじめるぞ', 12, 1.0),
}


def main():
    manifest = {}
    mpath = OUT / 'manifest.json'
    old = json.loads(mpath.read_text()) if mpath.exists() else {}
    for key, (text, speaker, speed) in CLIPS.items():
        if (OUT / f'{key}.mp3').exists():
            print('skip', key, flush=True)
            continue
        k, name, size, sha = fetch(key, text, speaker, speed)
        manifest[key] = {'text': text, 'speaker': name, 'bytes': size, 'sha256': sha}
        print(f'{k} {name} {size}B', flush=True)
        time.sleep(7)
    old.update(manifest)
    mpath.write_text(json.dumps(old, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
