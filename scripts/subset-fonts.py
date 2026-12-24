#!/usr/bin/env python3
"""Splits each bundled font into several files, so that a browser downloads only those that a book
uses. The engine and the page load the same files.

    pip install -r scripts/requirements.txt && python3 scripts/subset-fonts.py

Downloads the published fonts (SOURCES) to target/font-sources and checks their checksums. Then
writes:

  assets/fonts/<name>.ttf       Latin letters and punctuation (the core)
  assets/fonts/<name>.sym.ttf   symbols
  assets/fonts/<name>.ext.ttf   the rest of the font
  app/src/styles/fonts.css      an @font-face for each file, with its characters as unicode-range
  app/src/styles/previews.css   small fonts for the theme settings (see `previews`)

scripts/font-parts.txt says which characters are in which part. The engine looks for a character in
the same order, "Literata", "Literata~sym", "Literata~ext". The script checks that the files have
every character of the published font, except those left out in font-parts.txt, at the same width.

The families in LIGHTER are also split by weight: <name>.ttf has the weights from 400 up, and
<name>-Light.ttf those below, which no built-in theme uses. The default of their weight axis is 400,
so the outlines and widths of both files are exactly the published ones.

Layout features that are not in FEATURES and the tables for vertical text are left out.

The same sources and version of fontTools always give identical files, as each keeps the timestamp
of its source. The nightly run generates them again and compares them with the committed ones.
"""
import base64, hashlib, io, os, sys, urllib.request, zipfile
from fontTools.ttLib import TTFont
from fontTools import subset
from fontTools.varLib import instancer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'target/font-sources')
OUT = os.path.join(ROOT, 'assets/fonts')
CSS = os.path.join(ROOT, 'app/src/styles/fonts.css')
PREVIEWS = os.path.join(ROOT, 'app/src/styles/previews.css')

# Where the fonts are published, at fixed versions: one commit of the Google Fonts repository, and
# SIL's release 7.000 of Charis.
GOOGLE = 'https://raw.githubusercontent.com/google/fonts/1179807583d55291a13604e30b6affd988d08bb4/ofl/'
CHARIS = ('https://software.sil.org/downloads/r/charis/Charis-7.000.zip',
          'e3237b1303c5d31af8f59b1d1914886c5e873b77c71390e4742fb3bc1c187666')
# the name of the file here: (its URL, its sha256)
SOURCES = {
    'Literata': (GOOGLE + 'literata/Literata%5Bopsz,wght%5D.ttf', 'b41138c9373112f32abb589cc22e8674b06ed4048b0c513be922bdd26f274440'),
    'Literata-Italic': (GOOGLE + 'literata/Literata-Italic%5Bopsz,wght%5D.ttf', 'd483dfaeba9cbf4ce71d32a52ee65df82f7e35b15fff8d1011cdb242d1fcd465'),
    'Inter': (GOOGLE + 'inter/Inter%5Bopsz,wght%5D.ttf', '29160a80ff49ddcab2c97711247e08b1fab27a484a329ce8b813d820dc559031'),
    'Inter-Italic': (GOOGLE + 'inter/Inter-Italic%5Bopsz,wght%5D.ttf', 'acd98e64795781b2058f07b18475e0ecee2a0fe2b42a49e2f9e37d0d6bf66ce6'),
    'Newsreader': (GOOGLE + 'newsreader/Newsreader%5Bopsz,wght%5D.ttf', '8a08d13f8a6c0d51be379a60af84f945f65369a67e509ee3c3bdcc421254d7c1'),
    'Newsreader-Italic': (GOOGLE + 'newsreader/Newsreader-Italic%5Bopsz,wght%5D.ttf', '796668611f80b64d5adf182fde3b6f29ed83b4e7cbec7b96937e84ac01364792'),
    'Fraunces': (GOOGLE + 'fraunces/Fraunces%5BSOFT,WONK,opsz,wght%5D.ttf', '177ff6c0f14e5550a3c624247cd1189611d4eb65d000b14944c63d967958abbb'),
    'Fraunces-Italic': (GOOGLE + 'fraunces/Fraunces-Italic%5BSOFT,WONK,opsz,wght%5D.ttf', 'b24448c43702fac4ee856781d461a0dfba8d8e594b6e8e190234b75fed2c0e01'),
    'NunitoSans': (GOOGLE + 'nunitosans/NunitoSans%5BYTLC,opsz,wdth,wght%5D.ttf', 'f934d7142fb4784bf828da485b7dcbd90c0c80d514e9d49a5da0ed3a1ae2491d'),
    'NunitoSans-Italic': (GOOGLE + 'nunitosans/NunitoSans-Italic%5BYTLC,opsz,wdth,wght%5D.ttf', 'd9d5db18f3c11221a4fbb553cbc709391c1179964c7eaa4466ef43c78aa4492f'),
    'JetBrainsMono': (GOOGLE + 'jetbrainsmono/JetBrainsMono%5Bwght%5D.ttf', '48715a42ec242c21e9f02692891e147d022299a52e48d5e413e1a942193ffeda'),
    'Charis-Regular': (CHARIS, 'c03738834bd3a43c3e4a59b11878bd6ede3ee505998242ae649ed1f9cd2edcf6'),
    'Charis-Italic': (CHARIS, 'f6e3e822b125aca03337f15cdd094663efaa784b67b766b9370d9f1bf5c2cb2e'),
    'Charis-Medium': (CHARIS, '92e1ba5b07631d639a414fe3f588b81f1d23c915b5ac0608f58a3a284919ebf7'),
    'Charis-MediumItalic': (CHARIS, 'b33939e26e5e0c762e189d4be877d9df56bb99412916838a636c9c80129189cc'),
    'Charis-SemiBold': (CHARIS, '2287610136946b4c060c2a964a4e262649f01fdd755ad85b20241ca34bde411c'),
    'Charis-SemiBoldItalic': (CHARIS, 'afcc3eda7e84f21bba0c5cacf4e5cd551651626514251443c1a63c077aa14235'),
    'Charis-Bold': (CHARIS, '64e353674f294993fe979075e351afa5da367a8dd16a860e04eba103cb1cdb08'),
    'Charis-BoldItalic': (CHARIS, 'd832bcf31000994b07ab8f73b69127d12e764d8c3c67b7c90e58f1d740291d00'),
}


def fetch(url, sha):
    with urllib.request.urlopen(url) as r:
        data = r.read()
    if hashlib.sha256(data).hexdigest() != sha:
        sys.exit(f'{url}: the checksum is wrong')
    return data


def source(name):
    """The path of the published font. It is downloaded once, and its checksum is checked every time."""
    path = os.path.join(SRC, name + '.ttf')
    url, sha = SOURCES[name]
    if not (os.path.exists(path) and hashlib.sha256(open(path, 'rb').read()).hexdigest() == sha):
        os.makedirs(SRC, exist_ok=True)
        if url == CHARIS:
            with zipfile.ZipFile(io.BytesIO(fetch(*CHARIS))) as z:
                data = z.read(f'Charis-7.000/{name}.ttf')
        else:
            data = fetch(url, sha)
        if hashlib.sha256(data).hexdigest() != sha:
            sys.exit(f'{name}: the checksum is wrong')
        open(path, 'wb').write(data)
    return path


def opened(path):
    """Opens a font. If uharfbuzz is installed, fontTools would let HarfBuzz pack the tables, and the
    file would differ from one written on a machine without it. That is turned off."""
    return TTFont(path, recalcTimestamp=False, cfg={'fontTools.ttLib.tables.otBase:USE_HARFBUZZ_REPACKER': False})


# The layout features that are used: those that browsers and harfrust apply by default, and those that
# reader.css and the press turn on (old-style figures and small capitals). `frac`, `numr` and `dnom`
# are applied by default around a fraction slash (U+2044).
FEATURES = ['ccmp', 'locl', 'rvrn', 'rlig', 'rclt', 'calt', 'clig', 'liga', 'curs', 'dist', 'kern', 'mark', 'mkmk',
            'abvm', 'blwm', 'frac', 'numr', 'dnom', 'onum', 'pnum', 'smcp', 'c2sc']
UNUSED = ['VVAR', 'vhea', 'vmtx', 'VORG']
# The families that are split at the weight 400, which is the default of their weight axis.
LIGHTER = ('Literata', 'Inter', 'Newsreader')

# family, file, CSS weight, style. app/src/core/fonts.ts has the same list, and scripts/fonts.mjs
# compares it with the CSS written here.
FACES = [
    (f, f + i + part, w, s) for f in LIGHTER for i, s in (('', 'normal'), ('-Italic', 'italic'))
    for part, w in (('', '400 1000'), ('-Light', '100 399'))
] + [
    ('Fraunces', 'Fraunces', '100 1000', 'normal'), ('Fraunces', 'Fraunces-Italic', '100 1000', 'italic'),
    ('Nunito Sans', 'NunitoSans', '100 1000', 'normal'), ('Nunito Sans', 'NunitoSans-Italic', '100 1000', 'italic'),
    ('JetBrains Mono', 'JetBrainsMono', '100 1000', 'normal'),
] + [('Charis', f'Charis-{n}', str(w), s) for w, (u, i) in zip((400, 500, 600, 700), (('Regular', 'Italic'), ('Medium', 'MediumItalic'), ('SemiBold', 'SemiBoldItalic'), ('Bold', 'BoldItalic'))) for n, s in ((u, 'normal'), (i, 'italic'))]


ENDS = ['core', 'sym', 'ext']


def parts():
    """The parts of a font with their ranges, in the order in which a character is looked for."""
    out = {}
    for line in open(os.path.join(os.path.dirname(__file__), 'font-parts.txt')):
        line = line.split('#')[0].strip()
        if line in ('core', 'sym', 'none'):
            ranges = out[line] = []
        elif line:
            a, _, b = line.partition('-')
            ranges.append((int(a, 16), int(b or a, 16)))
    return out


def part_of(c, ranges):
    return next((part for part, rs in ranges.items() if any(a <= c <= b for a, b in rs)), 'ext')


def compact(cps):
    """Code points as the value of a CSS unicode-range."""
    cps = sorted(cps)
    out, i = [], 0
    while i < len(cps):
        j = i
        while j + 1 < len(cps) and cps[j + 1] == cps[j] + 1:
            j += 1
        out.append(f'U+{cps[i]:X}' if i == j else f'U+{cps[i]:X}-{cps[j]:X}')
        i = j + 1
    return ', '.join(out)


def half(f, light):
    """The font with only the weights from 400 up, or down if `light`. The published variations of these
    weights are put back afterwards, because fontTools computes them again and rounds them."""
    wght = next(a for a in f['fvar'].axes if a.axisTag == 'wght')
    assert wght.defaultValue == 400
    ours = lambda v: 'wght' not in v.axes or (v.axes['wght'][1] < 0) == light
    kept = {g: [v for v in vs if ours(v)] for g, vs in f['gvar'].variations.items()}
    limits = (wght.minValue, 400, 400) if light else (400, 400, wght.maxValue)
    f = instancer.instantiateVariableFont(f, {'wght': limits}, optimize=False,
                                          overlap=instancer.OverlapMode.KEEP_AND_DONT_SET_FLAGS)
    f['gvar'].variations.update((g, v) for g, v in kept.items() if g in f['gvar'].variations)
    return f


def cut(src, dst, cps, part=None):
    opts = subset.Options()
    opts.layout_features = FEATURES
    opts.drop_tables += UNUSED
    opts.hinting = True                # keeps `prep`: without it FreeType hints the font itself
    opts.notdef_outline = True
    opts.name_IDs = ['*']
    opts.name_languages = ['*']
    opts.glyph_names = False
    opts.legacy_kern = True
    opts.symbol_cmap = True
    f = opened(src)
    s = subset.Subsetter(opts)
    s.populate(unicodes=cps)
    s.subset(f)
    if part:
        f = half(f, part == 'light')
    f.save(dst)


def widths(path):
    f = TTFont(path)
    cmap, hmtx = f.getBestCmap(), f['hmtx'].metrics
    return {c: hmtx[g][0] for c, g in cmap.items()}


def preview(name, text):
    """The font with only the characters of `text`, at the size of the previews, in base64."""
    f = opened(source(name))
    if 'fvar' in f:
        # the weight and the axes that a theme sets stay variable, as the user can change them
        size = {'opsz': 21, 'wdth': 100, 'YTLC': 500}
        at = {a.axisTag: min(a.maxValue, max(a.minValue, size[a.axisTag])) for a in f['fvar'].axes if a.axisTag in size}
        f = instancer.instantiateVariableFont(f, at)
    opts = subset.Options()
    opts.layout_features = ['kern']
    opts.hinting = True                # as in `cut`
    opts.name_IDs = []
    s = subset.Subsetter(opts)
    s.populate(text=text)
    s.subset(f)
    out = io.BytesIO()
    f.save(out)
    return base64.b64encode(out.getvalue()).decode()


def previews():
    """Writes previews.css: for each family a font named "<family> preview", in the stylesheet itself,
    with the letters of "Aa" and of the family's name. The theme settings show the families in them
    without downloading the fonts. All together are about 65 KB."""
    css = ['/* Generated by scripts/subset-fonts.py: do not edit. For each family, a font with only the',
           '   letters of "Aa" and of its name, in which the theme settings show it. */']
    for fam, name, weight, style in FACES:
        if style == 'italic' or fam == 'JetBrains Mono' or name.endswith('-Light'):
            continue
        # with a space, because a browser takes the line height from the first font that has one
        data = preview(name, 'Aa ' + (fam if weight != '500' and weight != '600' and weight != '700' else ''))
        weight = '100 1000' if weight == '400 1000' else weight  # previews are not split by weight
        css.append(f'@font-face {{ font-family: "{fam} preview"; src: url("data:font/ttf;base64,{data}") format("truetype"); font-weight: {weight}; }}')
    open(PREVIEWS, 'w').write('\n'.join(css) + '\n')
    print(f'previews: {os.path.getsize(PREVIEWS) // 1024} KB; wrote {os.path.relpath(PREVIEWS, ROOT)}')


def main():
    ranges = parts()
    css = ['/* Generated by scripts/subset-fonts.py: do not edit. The bundled fonts, each split by',
           '   unicode-range into its core, its symbols and the rest (core/fonts.ts). */']
    total = dict.fromkeys(ENDS, 0)
    for fam, name, weight, style in FACES:
        src = source(name.removesuffix('-Light'))
        part = 'light' if name.endswith('-Light') else 'heavy' if fam in LIGHTER else None
        w0 = widths(src)
        common = f'font-weight: {weight}; font-style: {style}; font-display: block;'
        said = []
        for end in ENDS:
            cps = {c for c in w0 if part_of(c, ranges) == end}
            if not cps:
                continue
            file = name + ('' if end == 'core' else f'.{end}') + '.ttf'
            path = os.path.join(OUT, file)
            cut(src, path, cps, part)
            # the part has all its characters, at the published widths
            w = widths(path)
            assert set(w) == cps, file
            bad = [c for c in cps if w[c] != w0[c]]
            assert not bad, f'{file}: widths differ for {bad[:5]}'
            total[end] += os.path.getsize(path)
            said.append(f'{end} {os.path.getsize(path) // 1024:4d} KB of {len(cps):4d}')
            css.append(f'@font-face {{ font-family: "{fam}"; src: url("/fonts/{file}") format("truetype"); {common} unicode-range: {compact(cps)}; }}')
        print(f'{name:24s} {os.path.getsize(src) // 1024:5d} KB → {", ".join(said)}')
    open(CSS, 'w').write('\n'.join(css) + '\n')
    print(f'all: {", ".join(f"{end} {n // 1024} KB" for end, n in total.items())}; wrote {os.path.relpath(CSS, ROOT)}')
    previews()


if __name__ == '__main__':
    sys.exit(main())
