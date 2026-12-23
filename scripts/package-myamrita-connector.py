#!/usr/bin/env python3
"""Build a store ZIP for one verified AUMS UI HTTPS origin (stdlib only)."""

import argparse
import json
import re
import struct
import zlib
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZIP_DEFLATED, ZipFile


def icon(size):
    navy, white = bytes((36, 49, 112, 255)), bytes((255, 255, 255, 255))
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            px, py = (x + 0.5) / size, (y + 0.5) / size
            left = 0.5 - (py - 0.23) * 0.47
            right = 1 - left
            letter = 0.23 <= py <= 0.78 and (
                left - 0.045 <= px <= left + 0.045
                or right - 0.045 <= px <= right + 0.045
                or (0.55 <= py <= 0.64 and left <= px <= right)
            )
            row.extend(white if letter else navy)
        rows.append(row)

    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))

    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(b''.join(rows))) + chunk(b'IEND', b''))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--origin', required=True, help='Exact HTTPS AUMS UI production origin')
    parser.add_argument('--out', type=Path, required=True, help='ZIP output path (must not already exist)')
    args = parser.parse_args()
    host = ''
    try:
        url = urlsplit(args.origin)
        host = url.hostname or ''
        valid = (url.scheme == 'https' and url.netloc == host and url.path in ('', '/')
                 and not url.query and not url.fragment and not url.username
                 and re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}', host)
                 and not host.endswith(('.localhost', '.local', '.internal')))
    except ValueError:
        valid = False
    if not valid:
        parser.error('--origin must be an exact public HTTPS host, without a path, port, credentials or wildcard')
    origin = f'https://{host}'
    src = Path(__file__).resolve().parents[1] / 'extension'
    manifest = json.loads((src / 'manifest.json').read_text(encoding='utf-8'))
    manifest['content_scripts'][0]['matches'] = [origin + '/*']
    manifest['icons'] = {str(size): f'icons/{size}.png' for size in (16, 32, 48, 128)}
    with ZipFile(args.out, 'x', ZIP_DEFLATED) as archive:
        archive.writestr('manifest.json', json.dumps(manifest, indent=2) + '\n')
        archive.writestr('config.js', f'globalThis.AUMS_UI_ORIGINS = {json.dumps([origin])};\n')
        for filename in ('bridge.js', 'worker.mjs', 'policy.mjs', 'profile.mjs', 'absences.mjs', 'consent.html', 'consent.mjs'):
            archive.write(src / filename, filename)
        for size in (16, 32, 48, 128):
            archive.writestr(f'icons/{size}.png', icon(size))
    print(f'Packed MyAmrita Connector {manifest["version"]} for {origin}: {args.out}')


if __name__ == '__main__':
    main()