#!/usr/bin/env python3
"""v0.2.0 voice: the sleeping lord's snores and his wake-up / chase lines (VOICEVOX public API)."""
import json, time
from pathlib import Path
from gen_voice import fetch, OUT

CLIPS = {
    'snore-a':  ('むにゃ…すぴー…', 11, 0.95),
    'snore-b':  ('すぴー…すぴー…', 11, 0.9),
    'yawn':     ('ふぁ〜…むにゃむにゃ…', 11, 0.95),
    'wake':     ('何奴だ！！', 40, 1.08),
    'chase':    ('曲者め、待てぃ！！', 40, 1.06),
}

def main():
    manifest = {}
    mpath = OUT / 'manifest.json'
    old = json.loads(mpath.read_text()) if mpath.exists() else {}
    for key, (text, speaker, speed) in CLIPS.items():
        if (OUT / f'{key}.mp3').exists():
            print('skip', key, flush=True); continue
        k, name, size, sha = fetch(key, text, speaker, speed)
        manifest[key] = {'text': text, 'speaker': speaker, 'bytes': size, 'sha256': sha}
        print(f'{k} {name} {size}B', flush=True)
        time.sleep(7)
    old.update(manifest)
    mpath.write_text(json.dumps(old, ensure_ascii=False, indent=1))

if __name__ == '__main__':
    main()
