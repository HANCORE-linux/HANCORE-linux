"""Independent clickable slices for two native README connection groups."""
from html import escape

PROJECTS = ('shibumi', 'omaq', 'marketplace')
# Two rows of two: the image mounts, then the shallow information cards. Each slice is a card
# and a half wide, so the pair sits centred and the three column rails pass beside the cards.
PAIRS = (('rumb', 'fetch-logos'), ('info-waybar', 'info-qs-dots'))
# Mounts that also ship a looping WebP; a still stays for prefers-reduced-motion.
MOTION = ('rumb', 'fetch-logos')
WIDE_MIN = 1280
# Every image mount: the 340-unit landscape window plus frame, caption and shadow.
MOUNT = 480
# Quiet routes; brighter signal segments and terminals.
ROUTE_INK = {'dark': '#48525b', 'light': '#a1a6ab'}
SIGNAL_INK = {'dark': '#e8e3d9', 'light': '#41474d'}


def specs(popular, details):
    result = [dict(slug=slug, kind='project', column=i, source=f'assets/{slug}',
                   width=624, height=120 + MOUNT, x=0, y=120, body_height=MOUNT)
              for i, slug in enumerate(PROJECTS)]
    for row, (height, y, body_height) in zip(PAIRS, ((MOUNT + 40, 20, MOUNT), (272, 40, 192))):
        result += [dict(slug=slug, kind='pair', column=column, source=f'assets/{slug}',
                        width=936, height=height, x=312 * (1 - column), y=y, body_height=body_height)
                   for column, slug in enumerate(row)]
    result += [dict(slug=f'info-{card["slug"]}', kind='highlight', column=i, source=f'assets/info-{card["slug"]}',
                    width=624, height=232, x=0, y=40, body_height=192)
               for i, card in enumerate(c for c in details if c['group'] == 'highlights')]
    result += [dict(slug=f'theme-{work["theme_slug"]}', kind='theme-top' if i < 3 else 'theme-bottom',
                    column=i % 3, source=f'collection/assets/{work["theme_slug"]}', width=624,
                    height=680 if i < 3 else 612, x=0, y=120 if i < 3 else 40, body_height=492)
               for i, work in enumerate(popular)]
    result.append(dict(slug='info-archive', kind='archive', column=1, source='assets/info-archive',
                       width=624, height=232, x=0, y=40, body_height=192))
    return result


def connected_svg(spec, mode):
    line, bright = ROUTE_INK[mode], SIGNAL_INK[mode]
    kind, column = spec['kind'], spec['column']
    hub = ''
    if kind in ('project', 'theme-top'):
        route = ['M624 48H312V136', 'M0 48H624M312 8V136', 'M0 48H312V136'][column]
        segment = ['M468 48H524', 'M312 76V112', 'M100 48H156'][column]
        end = spec['y'] + (spec['body_height'] - 32 if kind == 'project' else 472)
        route += f'M312 {end}V{spec["height"]}'
        terminals = f'M301 136H323M301 {end}H323'
        if column == 1:
            hub = '<rect x="308" y="4" width="8" height="8" fill="#df6124" />'
    elif kind == 'pair':
        # Outer rail, shared centre rail and a short stub to the mount's outer edge. The mount
        # spans 16 to body_height - 32 below its y (a card's 192-unit body: 16 to 164).
        height = spec['height']
        middle = spec['y'] + (spec['body_height'] - 16) // 2 if spec['body_height'] > 192 else spec['y'] + 90
        if column == 0:
            route, terminals = f'M312 0V{height}M936 0V{height}M312 {middle}H336', f'M336 {middle - 9}V{middle + 9}'
            segment = 'M936 10V34'
        else:
            route, terminals = f'M0 0V{height}M624 0V{height}M624 {middle}H600', f'M600 {middle - 9}V{middle + 9}'
            segment = 'M0 10V34'
    elif kind == 'theme-bottom':
        route = 'M312 0V56' + ['M312 512V584H624', 'M312 512V612M0 584H624', 'M312 512V584H0'][column]
        segment = 'M312 12V32' + ['M468 584H524', 'M312 590V608', 'M100 584H156'][column]
        terminals = 'M301 56H323M301 512H323'
    else:
        route, segment, terminals = 'M312 0V56', 'M312 12V32', 'M301 56H323'
    return f'''<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="{spec['width'] * 2}" height="{spec['height'] * 2}" viewBox="0 0 {spec['width']} {spec['height']}">
  <title>{escape(spec['slug'])} — independent card with decorative connection route</title>
  <image x="{spec['x']}" y="{spec['y']}" width="624" height="{spec['body_height']}" xlink:href="{spec['source']}-{mode}.png" />
  <path d="{route}" fill="none" stroke="{line}" stroke-width="2.5" />
  <path d="{segment}" fill="none" stroke="{bright}" stroke-width="3.5" />
  <path d="{terminals}" fill="none" stroke="{bright}" stroke-width="3" />
  {hub}
</svg>'''


def connected_picture(spec, url, alt, title=None):
    # Adjacent top-aligned images and explicit line breaks join in both axes.
    # No image map, merged click target, CSS positioning or README script.
    width = round(spec['width'] * 248 / 624)
    height = round(spec['height'] * 248 / 624)
    fallback_height = round(spec['body_height'] * 248 / 624)
    slug = spec['slug']
    extension = 'svg' if spec['kind'].startswith('theme-') else 'png'
    tooltip = f' title="{escape(title, quote=True)}"' if title else ''
    # Animated sources come first and only apply when motion is welcome; the stills follow.
    moving = 'prefers-reduced-motion: no-preference'
    motion = (f'<source media="({moving}) and (min-width: {WIDE_MIN}px) and (prefers-color-scheme: dark)" srcset="./assets/connected-{slug}-dark.webp" width="{width}" height="{height}" />'
              f'<source media="({moving}) and (min-width: {WIDE_MIN}px) and (prefers-color-scheme: light)" srcset="./assets/connected-{slug}-light.webp" width="{width}" height="{height}" />'
              f'<source media="({moving}) and (prefers-color-scheme: dark)" srcset="./{spec["source"]}-dark.webp" />'
              f'<source media="({moving})" srcset="./{spec["source"]}-light.webp" />') if slug in MOTION else ''
    return (f'<a href="{escape(url, quote=True)}"><picture>{motion}'
            f'<source media="(min-width: {WIDE_MIN}px) and (prefers-color-scheme: dark)" srcset="./assets/connected-{slug}-dark.{extension}" width="{width}" height="{height}" />'
            f'<source media="(min-width: {WIDE_MIN}px) and (prefers-color-scheme: light)" srcset="./assets/connected-{slug}-light.{extension}" width="{width}" height="{height}" />'
            f'<source media="(prefers-color-scheme: dark)" srcset="./{spec["source"]}-dark.{extension}" />'
            f'<img src="./{spec["source"]}-light.{extension}" alt="{escape(alt, quote=True)}" width="248" height="{fallback_height}" align="top"{tooltip} />'
            '</picture></a>')
