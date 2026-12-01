#!/usr/bin/env python3
"""Fetch the Ubuntu noble libraries Playwright's WebKit bundle needs into a private sysroot.

The sandbox image has a minimal Debian glibc and no GTK4/GStreamer, so the WPE MiniBrowser
cannot start. This script resolves the dependency closure of the seeds from the noble
Packages indexes, downloads the .debs from a mirror and inflates them into
/workspace/work/.webkit-sysroot (no root needed).
"""
import gzip, io, os, re, sys, tarfile, urllib.request
from pathlib import Path

BASE = 'http://ftp.riken.jp/Linux/ubuntu'
DEST = Path('/workspace/work/.webkit-sysroot')
CACHE = Path('/workspace/work/.webkit-debs')
SEEDS = [
    'libgl1-mesa-dri', 'libegl-mesa0', 'libglx-mesa0', 'libglapi-mesa', 'libgbm1',
    'libgtk-4-1', 'libgstreamer1.0-0', 'libgstreamer-plugins-base1.0-0',
    'libgstreamer-plugins-bad1.0-0', 'libgstreamer-gl1.0-0', 'libpango-1.0-0',
    'libpangocairo-1.0-0', 'libharfbuzz0b', 'libharfbuzz-icu0', 'libgdk-pixbuf-2.0-0',
    'libcairo2', 'libcairo-gobject2', 'libgraphene-1.0-0', 'libicu74', 'libxslt1.1',
    'liblcms2-2', 'libevent-2.1-7t64', 'libopus0', 'libavif16', 'libwebp7',
    'libwebpdemux2', 'libwebpmux3', 'libepoxy0', 'libjpeg-turbo8', 'libwayland-egl1',
    'libmanette-0.2-0', 'libenchant-2-2', 'libsecret-1-0', 'libhyphen0',
    'libglib2.0-0t64', 'libstdc++6', 'libgcc-s1', 'libxkbcommon0', 'libwayland-client0',
    'libwayland-server0', 'libwayland-cursor0', 'libgbm1', 'libdrm2', 'libgl1', 'libegl1',
    'libgles2', 'libx11-6', 'libxext6', 'libxrender1', 'libxi6', 'libxfixes3', 'libxcursor1',
    'libxrandr2', 'libxdamage1', 'libxcomposite1', 'libxkbcommon-x11-0', 'libatk1.0-0t64',
    'libatk-bridge2.0-0t64', 'libatspi2.0-0t64', 'libcups2t64', 'libfontconfig1',
    'libfreetype6', 'libpng16-16t64', 'libpixman-1-0', 'libxcb1', 'libxcb-render0',
    'libxcb-shm0', 'libxml2', 'libzstd1', 'liblzma5', 'zlib1g', 'libbz2-1.0', 'libffi8',
    'libpcre2-8-0', 'libselinux1', 'libmount1', 'libblkid1', 'libsystemd0', 'libudev1',
    'libdbus-1-3', 'libexpat1', 'libuuid1', 'libcap2', 'libgcrypt20', 'libgpg-error0',
    'liblz4-1', 'libmd0', 'libbsd0', 'libunistring5', 'libidn2-0', 'libpsl5t64',
    'libnghttp2-14', 'libssl3t64', 'libsqlite3-0', 'libbrotli1', 'libsharpyuv0',
    'libaom3', 'libdav1d7', 'libsvtav1enc1d1', 'libgav1-1', 'librav1e0', 'libyuv0',
    'liborc-0.4-0t64', 'libdw1t64', 'libelf1t64', 'libunwind8', 'libabsl20220623t64',
    'libgraphite2-3', 'libthai0', 'libdatrie1', 'libfribidi0', 'libavahi-client3',
    'libavahi-common3', 'libkrb5-3', 'libk5crypto3', 'libkrb5support0', 'libcom-err2',
    'libkeyutils1', 'libgssapi-krb5-2', 'libtirpc3t64', 'libnsl2', 'libtinfo6',
    'libreadline8t64', 'libmpg123-0t64', 'libtwolame0', 'libwavpack1', 'libspeex1',
    'libvorbis0a', 'libvorbisenc2', 'libogg0', 'libflac12', 'libsndfile1', 'libmp3lame0',
    'libx264-164', 'libx265-199', 'libvpx9', 'libtheora0', 'libogg0', 'libvisual-0.4-0',
    'libgudev-1.0-0', 'libjson-glib-1.0-0', 'libproxy1v5', 'libsoup-3.0-0',
    'libcairo-script-interpreter2', 'libpangoft2-1.0-0', 'libpangoxft-1.0-0',
    'libgdk-pixbuf2.0-common', 'libglib2.0-0t64', 'libmount1', 'libacl1', 'libattr1',
]

def load_index(component):
    url = f'{BASE}/dists/noble/{component}/binary-amd64/Packages.gz'
    with urllib.request.urlopen(url, timeout=180) as r:
        data = gzip.decompress(r.read()).decode('utf-8', 'replace')
    pkgs = {}
    for block in data.split('\n\n'):
        if not block.strip():
            continue
        fields = {}
        key = None
        for line in block.split('\n'):
            if line.startswith(' ') and key:
                fields[key] += ' ' + line.strip()
            elif ':' in line:
                key, val = line.split(':', 1)
                fields[key] = val.strip()
        name = fields.get('Package')
        if not name:
            continue
        arch = fields.get('Architecture')
        if arch not in ('amd64', 'all'):
            continue
        ver = fields.get('Version', '')
        cur = pkgs.get(name)
        # prefer the newest version (naive comparison is fine for our purposes)
        if cur is None or ver > cur['version']:
            pkgs[name] = {'name': name, 'version': ver, 'filename': fields.get('Filename', ''),
                          'depends': fields.get('Depends', '') + ',' + fields.get('Pre-Depends', '')}
    return pkgs

def resolve(pkgs, seeds):
    have, queue = set(), list(seeds)
    while queue:
        name = queue.pop(0)
        if name in have or name not in pkgs:
            if name not in pkgs and name not in have:
                print('  (no package)', name, file=sys.stderr)
            continue
        have.add(name)
        for dep in pkgs[name]['depends'].split(','):
            dep = dep.strip()
            if not dep:
                continue
            dep = dep.split('|')[0].strip()
            dep = re.sub(r'\(.*?\)', '', dep).strip()
            dep = dep.split(':')[0]
            if dep and dep not in have and dep in pkgs:
                queue.append(dep)
    return have

def fetch(pkg):
    dest = CACHE / Path(pkg['filename']).name
    if dest.exists() and dest.stat().st_size > 1000:
        return dest
    url = f"{BASE}/{pkg['filename']}"
    CACHE.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(url, timeout=180) as r:
        dest.write_bytes(r.read())
    return dest

def extract(deb, dest):
    raw = deb.read_bytes()
    if not raw.startswith(b'!<arch>\n'):
        return
    pos, members = 8, {}
    while pos < len(raw):
        header = raw[pos:pos + 60]
        if len(header) < 60:
            break
        name = header[:16].decode().strip()
        size = int(header[48:58].decode().strip())
        body = raw[pos + 60:pos + 60 + size]
        members[name] = body
        pos += 60 + size + (size % 2)
    for key, body in members.items():
        if not key.startswith('data.tar'):
            continue
        try:
            if key.endswith('.zst'):
                import zstandard
                body = zstandard.ZstdDecompressor().decompress(body, max_output_size=800 * 1024 * 1024)
            tf = tarfile.open(fileobj=io.BytesIO(body), mode='r:')
        except Exception as e:
            print('  extract fail', dest.name, key, e, file=sys.stderr)
            continue
        for m in tf.getmembers():
            if m.isfile() or m.issym() or m.islnk():
                try:
                    tf.extract(m, dest, filter='data')
                except Exception:
                    pass

def main():
    print('indexes...', flush=True)
    pkgs = load_index('main')
    pkgs.update(load_index('universe'))
    print('packages known:', len(pkgs), flush=True)
    names = resolve(pkgs, SEEDS)
    print('closure size:', len(names), flush=True)
    DEST.mkdir(parents=True, exist_ok=True)
    total = 0
    for i, n in enumerate(sorted(names)):
        p = pkgs[n]
        try:
            deb = fetch(p)
            total += deb.stat().st_size
            extract(deb, DEST)
        except Exception as e:
            print('fail', n, e, file=sys.stderr)
        if i % 20 == 0:
            print(i, n, f'{total / 1e6:.0f}MB', flush=True)
    print('done', len(names), f'{total / 1e6:.0f}MB')

if __name__ == '__main__':
    main()
