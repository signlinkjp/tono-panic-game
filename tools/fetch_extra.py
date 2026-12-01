#!/usr/bin/env python3
"""Fetch and extract a few extra Ubuntu noble packages into the private WebKit sysroot."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch_webkit_deps as F

pkgs = F.load_index('main')
pkgs.update(F.load_index('universe'))
for name in sys.argv[1:]:
    p = pkgs.get(name)
    if not p:
        print('missing package', name)
        continue
    deb = F.fetch(p)
    F.extract(deb, F.DEST)
    print('ok', name, deb.stat().st_size // 1024, 'KB')
