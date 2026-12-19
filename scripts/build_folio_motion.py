#!/usr/bin/env python3
"""Animated variants of the two image mounts in the project pair.

A local step: it needs Pillow with WebP, which the daily star refresh does not install.
The refresh never touches these files; `--check` (plain Python) tells when a changed mount
or source has made them stale. Animated WebP keeps the mount's soft shadow, which GIF cannot.
"""
import argparse
import hashlib
import json
from pathlib import Path
import struct

from build_folio import PROJECT_CROPS
from folio_connections import MOTION, specs as connection_specs

ROOT = Path(__file__).resolve().parents[1]
FOLIO = ROOT / 'folio'
MANIFEST = FOLIO / 'motion.json'
# Two device pixels per README pixel: a 248 px mount and its 372 px connected slice.
SIZES = {'plain': (496, 382), 'connected': (744, 414)}
QUALITY = 88
CLIPS = {
    'rumb': {
        'kind': 'loop', 'source': 'folio/sources/motion/rumb.webp', 'frame_ms': 66, 'blend_tail': 3,
        'origin': 'rumb v0.1.10 (e0194b9) demo data, motion_frames 378–510, every second frame (170 × 50, Labra), '
                  'rasterised with visualizations/tools/termshot.py and cropped to the mount viewport. '
                  'Frame 440 is the still mount. The last three frames blend into the first to close the loop.',
    },
    'fetch-logos': {
        'kind': 'slides', 'hold_ms': 2600, 'fade_ms': 70, 'fade_steps': 5,
        'source': ['folio/sources/fetch-logos.png', 'folio/sources/motion/fetch-logos-ghost.png',
                   'folio/sources/motion/fetch-logos-noir.png', 'folio/sources/motion/fetch-logos-giant.png'],
        'origin': 'fetch-logos assets/demo.gif at commit 000fbe7 (sha256 b2658df4cc15…), coalesced frames 120, 186, 236 and 318: '
                  'Hand of Code, Ghost, Noir and Giant. Held unretouched; the short transitions are linear blends of two neighbours.',
    },
}
assert set(CLIPS) == set(MOTION)


def checksum(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sources(slug):
    source = CLIPS[slug]['source']
    return [source] if isinstance(source, str) else source


def inputs(slug):
    """Everything an animation is composed from. SVG text is stable across renderers; PNG bytes are not."""
    return [*sources(slug), *[f'folio/{prefix}{slug}-{mode}.svg' for prefix in ('', 'connected-') for mode in ('dark', 'light')]]


def outputs(slug):
    return [f'folio/assets/{prefix}{slug}-{mode}.webp' for prefix in ('', 'connected-') for mode in ('dark', 'light')]


def webp_info(path):
    """Canvas size, frame count and loop count from the RIFF container; no image library."""
    data = path.read_bytes()
    assert data[:4] == b'RIFF' and data[8:12] == b'WEBP', path
    position, info = 12, {'frames': 0, 'duration_ms': 0}
    while position + 8 <= len(data):
        tag, size = data[position:position + 4], struct.unpack('<I', data[position + 4:position + 8])[0]
        body = data[position + 8:position + 8 + size]
        if tag == b'VP8X':
            info['alpha'], info['animated'] = bool(body[0] & 0x10), bool(body[0] & 0x02)
            info['size'] = (int.from_bytes(body[4:7], 'little') + 1, int.from_bytes(body[7:10], 'little') + 1)
        elif tag == b'ANIM':
            info['loops'] = struct.unpack('<H', body[4:6])[0]
        elif tag == b'ANMF':
            info['frames'] += 1
            info['duration_ms'] += int.from_bytes(body[12:15], 'little')
        position += 8 + size + (size & 1)
    return info


def clip_frames(slug):
    """Original frames at source resolution with their display time."""
    from PIL import Image, ImageSequence
    clip = CLIPS[slug]
    if clip['kind'] == 'loop':
        frames = [frame.convert('RGB') for frame in ImageSequence.Iterator(Image.open(ROOT / clip['source']))]
        assert frames[0].size == tuple(PROJECT_CROPS[slug][2:])
        tail = clip['blend_tail']
        for step in range(tail):
            index = len(frames) - tail + step
            frames[index] = Image.blend(frames[index], frames[0], (step + 1) / (tail + 1))
        return [(frame, clip['frame_ms']) for frame in frames]
    x, y, w, h = PROJECT_CROPS[slug]
    stills = [Image.open(ROOT / name).convert('RGB').crop((x, y, x + w, y + h)) for name in clip['source']]
    frames = []
    for index, still in enumerate(stills):
        following = stills[(index + 1) % len(stills)]
        frames.append((still, clip['hold_ms']))
        frames += [(Image.blend(still, following, (step + 1) / (clip['fade_steps'] + 1)), clip['fade_ms'])
                   for step in range(clip['fade_steps'])]
    return frames


def window(spec, variant):
    """The mount's 560 × 340 image window in output pixels, grown to whole pixels."""
    width, height = SIZES[variant]
    if variant == 'connected':
        sx, sy, left, top = width / spec['width'], height / spec['height'], spec['x'] + 32, spec['y'] + 24
    else:
        sx, sy, left, top = width / 624, height / spec['body_height'], 32, 24
    return (int(left * sx), int(top * sy), -int(-(left + 560) * sx // 1), -int(-(top + 340) * sy // 1))


def build():
    from PIL import Image
    by_slug = {spec['slug']: spec for spec in connection_specs([], []) if spec['slug'] in CLIPS}
    manifest = {'description': 'Animated WebP variants of the paired image mounts, composed from unchanged source frames over the still exports.',
                'quality': QUALITY, 'clips': {}}
    for slug, clip in CLIPS.items():
        frames = clip_frames(slug)
        for variant, prefix in (('plain', ''), ('connected', 'connected-')):
            left, top, right, bottom = window(by_slug[slug], variant)
            scaled = [frame.resize((right - left, bottom - top), Image.LANCZOS) for frame, _ in frames]
            for mode in ('dark', 'light'):
                base = Image.open(FOLIO / 'assets' / f'{prefix}{slug}-{mode}.png').convert('RGBA').resize(SIZES[variant], Image.LANCZOS)
                composed = []
                for frame in scaled:
                    image = base.copy()
                    image.paste(frame, (left, top))
                    composed.append(image)
                composed[0].save(FOLIO / 'assets' / f'{prefix}{slug}-{mode}.webp', save_all=True, append_images=composed[1:],
                                 duration=[ms for _, ms in frames], loop=0, quality=QUALITY, method=6, minimize_size=True)
        manifest['clips'][slug] = {
            'origin': clip['origin'], 'frames': len(frames), 'duration_ms': sum(ms for _, ms in frames),
            'inputs': {name: checksum(ROOT / name) for name in inputs(slug)},
            'outputs': {name: checksum(ROOT / name) for name in outputs(slug)},
        }
    MANIFEST.write_text(json.dumps(manifest, indent=2) + '\n')


def check():
    manifest = json.loads(MANIFEST.read_text())
    assert set(manifest['clips']) == set(CLIPS)
    by_slug = {spec['slug']: spec for spec in connection_specs([], []) if spec['slug'] in CLIPS}
    for slug, record in manifest['clips'].items():
        assert set(record['inputs']) == set(inputs(slug)) and set(record['outputs']) == set(outputs(slug))
        for section in ('inputs', 'outputs'):
            for name, digest in record[section].items():
                assert checksum(ROOT / name) == digest, f'Stale motion {section}: {name}; run scripts/build_folio_motion.py'
        for name in record['outputs']:
            info = webp_info(ROOT / name)
            variant = 'connected' if '/connected-' in name else 'plain'
            assert info['animated'] and info['alpha'] and info['loops'] == 0, name
            assert info['size'] == SIZES[variant] and info['frames'] == record['frames'], (name, info)
            assert info['duration_ms'] == record['duration_ms'] and 3000 <= info['duration_ms'] <= 15000, name
        spec = by_slug[slug]
        assert SIZES['connected'] == (round(spec['width'] * 248 / 624) * 2, round(spec['height'] * 248 / 624) * 2)
        assert SIZES['plain'] == (496, round(spec['body_height'] * 248 / 624) * 2)
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    if not args.check:
        build()
    manifest = check()
    total = sum((ROOT / name).stat().st_size for record in manifest['clips'].values() for name in record['outputs'])
    print(f'OK {len(manifest["clips"])} animated mounts in dark/light, plain and connected; {total / 1e6:.1f} MB in eight looping WebP files')


if __name__ == '__main__':
    main()
