import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))

from build_folio_motion import SIZES, check, outputs, webp_info, window  # noqa: E402
from folio_connections import MOTION, connected_picture, specs  # noqa: E402


class FolioMotionTest(unittest.TestCase):
    def setUp(self):
        self.specs = {spec['slug']: spec for spec in specs([], [])}

    def test_manifest_matches_sources_and_exports(self):
        manifest = check()
        self.assertEqual(set(manifest['clips']), set(MOTION))

    def test_exports_are_looping_alpha_webp_at_twice_the_readme_size(self):
        for slug in MOTION:
            for name in outputs(slug):
                info = webp_info(ROOT / name)
                self.assertTrue(info['animated'] and info['alpha'], name)
                self.assertEqual(info['loops'], 0, name)
                self.assertEqual(info['size'], SIZES['connected' if '/connected-' in name else 'plain'], name)
                self.assertLess((ROOT / name).stat().st_size, 800_000, name)

    def test_frames_cover_the_whole_image_window(self):
        for slug in MOTION:
            spec = self.specs[slug]
            for variant, (width, height) in SIZES.items():
                left, top, right, bottom = window(spec, variant)
                units = spec['width'] if variant == 'connected' else 624
                offset = spec['x'] if variant == 'connected' else 0
                self.assertLessEqual(left, (offset + 32) * width / units)
                self.assertGreaterEqual(right, (offset + 592) * width / units)
                self.assertLess(right - left, 560 * width / units + 2)
                self.assertTrue(0 < top < bottom < height)

    def test_animation_is_offered_only_when_motion_is_welcome(self):
        for slug, spec in self.specs.items():
            html = connected_picture(spec, 'https://example.com', 'alt')
            sources = re.findall(r'<source media="([^"]*)" srcset="([^"]*)"', html)
            moving = [(media, src) for media, src in sources if src.endswith('.webp')]
            if slug not in MOTION:
                self.assertEqual(moving, [], slug)
                continue
            self.assertEqual(len(moving), 4)
            self.assertEqual(sources[:4], moving, 'Animated sources must come first')
            self.assertTrue(all('prefers-reduced-motion: no-preference' in media for media, _ in moving))
            self.assertTrue(all('prefers-reduced-motion' not in media for media, _ in sources[4:]))
            self.assertEqual(len(sources), 7)
            self.assertIn(f'<img src="./assets/{slug}-light.png"', html)


if __name__ == '__main__':
    unittest.main()
