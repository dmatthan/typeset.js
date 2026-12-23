#!/usr/bin/env python3
"""Splits each bundled font into a core file and an extended one, so a browser fetches
only what a book uses (the engine and the page load the same files).

    pip install -r scripts/requirements.txt && python3 scripts/subset-fonts.py

Reads the fonts as published (fetched from SOURCES below, each checked against its
checksum, kept in target/font-sources) and crates/engine/core-ranges.txt (the engine has
the same ranges compiled in).
Writes assets/fonts/<name>.ttf (the core: Latin, punctuation, symbols) and
assets/fonts/<name>.ext.ttf (everything else the font has), and
app/src/styles/fonts.css: an @font-face for each, the core's and the extension's
unicode-range exact, so the browser picks a file per character as the engine's chain
does ("Literata", then "Literata~ext"). Checks that the two files together map every
character the original did, to glyphs of the same width.

A variable face whose own design is its regular weight (LIGHTER) is cut there too: the file
has the weights from regular up, `<name>-Light.ttf` those below, which no built-in theme
asks for. A face is two half fonts at that weight already, so nothing is rounded: a file's
outlines and widths are the published ones at every weight it has. Nor do the files keep
what nothing asks for: the layout features outside FEATURES, vertical writing's tables.

Also app/src/styles/previews.css, the faces a theme may be set in as Aa shows them before
any is chosen: "<name> preview", each only the letters of "Aa" and of its own name, in the
file itself (some 65 KB for all, where the faces are megabytes).

The output is the same bytes every time from the same sources and fontTools (each file
keeps its source's timestamp, not the hour it was made): regenerating and finding no
difference is the check that the committed fonts are these.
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

# Where each face is published, at a fixed version: Google Fonts' repository at one commit
# (the variable fonts, renamed here), SIL's release of Charis 7.000.
GOOGLE = 'https://raw.githubusercontent.com/google/fonts/1179807583d55291a13604e30b6affd988d08bb4/ofl/'
CHARIS = ('https://software.sil.org/downloads/r/charis/Charis-7.000.zip',
          'e3237b1303c5d31af8f59b1d1914886c5e873b77c71390e4742fb3bc1c187666')
# file here: (where from, sha256)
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
        sys.exit(f'{url}: not the bytes its checksum names')
    return data


def source(name):
    """The face as published: fetched once into target/font-sources, checked every time."""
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
            sys.exit(f'{name}: not the bytes its checksum names')
        open(path, 'wb').write(data)
    return path


def opened(path):
    """A face to be cut and saved. fontTools packs its tables itself: it would leave that to
    HarfBuzz where uharfbuzz is installed, and the bytes would be another machine's."""
    return TTFont(path, recalcTimestamp=False, cfg={'fontTools.ttLib.tables.otBase:USE_HARFBUZZ_REPACKER': False})


# What the reader's text asks for: what a browser and harfrust apply unasked, and what
# reader.css and the press turn on (old-style figures, small capitals). `frac` and its two
# are unasked too, around a fraction slash (U+2044).
FEATURES = ['ccmp', 'locl', 'rvrn', 'rlig', 'rclt', 'calt', 'clig', 'liga', 'curs', 'dist', 'kern', 'mark', 'mkmk',
            'abvm', 'blwm', 'frac', 'numr', 'dnom', 'onum', 'pnum', 'smcp', 'c2sc']
UNUSED = ['VVAR', 'vhea', 'vmtx', 'VORG']
# The families cut at their regular weight, 400 being where their own axis stands.
LIGHTER = ('Literata', 'Inter', 'Newsreader')

# family, file, weight (CSS), style — the same as app/src/core/fonts.ts (scripts/fonts.mjs
# checks the CSS written from these against it)
FACES = [
    (f, f + i + part, w, s) for f in LIGHTER for i, s in (('', 'normal'), ('-Italic', 'italic'))
    for part, w in (('', '400 1000'), ('-Light', '100 399'))
] + [
    ('Fraunces', 'Fraunces', '100 1000', 'normal'), ('Fraunces', 'Fraunces-Italic', '100 1000', 'italic'),
    ('Nunito Sans', 'NunitoSans', '100 1000', 'normal'), ('Nunito Sans', 'NunitoSans-Italic', '100 1000', 'italic'),
    ('JetBrains Mono', 'JetBrainsMono', '100 1000', 'normal'),
] + [('Charis', f'Charis-{n}', str(w), s) for w, (u, i) in zip((400, 500, 600, 700), (('Regular', 'Italic'), ('Medium', 'MediumItalic'), ('SemiBold', 'SemiBoldItalic'), ('Bold', 'BoldItalic'))) for n, s in ((u, 'normal'), (i, 'italic'))]


def core_ranges():
    out = []
    for line in open(os.path.join(os.path.dirname(__file__), '../crates/engine/core-ranges.txt')):
        line = line.split('#')[0].strip()
        if not line:
            continue
        a, _, b = line.partition('-')
        out.append((int(a, 16), int(b or a, 16)))
    return out


def in_ranges(c, ranges):
    return any(a <= c <= b for a, b in ranges)


def compact(cps):
    """Code points as unicode-range text: runs joined."""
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
    """The weights of a face from its regular one up (or down, `light`). Its variations are
    kept as they are published, those of the other half left out: fontTools' own would be
    worked out again, and rounded."""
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
    opts.hinting = True                # keep `prep`: FreeType autohints a font without it
    opts.notdef_outline = True
    opts.name_IDs = ['*']
    opts.name_languages = ['*']
    opts.glyph_names = False
    opts.legacy_kern = True
    opts.symbol_cmap = True
    # (the source's timestamp kept, so the same input makes the same bytes)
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
    """A face cut to these characters, at the size the cards are set in."""
    f = opened(source(name))
    if 'fvar' in f:
        # (the weight stays, which a reader changes, and the axes a theme sets)
        size = {'opsz': 21, 'wdth': 100, 'YTLC': 500}
        at = {a.axisTag: min(a.maxValue, max(a.minValue, size[a.axisTag])) for a in f['fvar'].axes if a.axisTag in size}
        f = instancer.instantiateVariableFont(f, at)
    opts = subset.Options()
    opts.layout_features = ['kern']
    opts.hinting = True                # (as in `cut`)
    opts.name_IDs = []
    s = subset.Subsetter(opts)
    s.populate(text=text)
    s.subset(f)
    out = io.BytesIO()
    f.save(out)
    return base64.b64encode(out.getvalue()).decode()


def previews():
    css = ['/* Generated by scripts/subset-fonts.py: do not edit. The faces a theme may be set in, as Aa',
           '   shows them before one is chosen: the letters of "Aa" and of each one\'s name. */']
    for fam, name, weight, style in FACES:
        if style == 'italic' or fam == 'JetBrains Mono' or name.endswith('-Light'):
            continue
        # (the space too: the browser takes a line's height from the first face that has it)
        data = preview(name, 'Aa ' + (fam if weight != '500' and weight != '600' and weight != '700' else ''))
        weight = '100 1000' if weight == '400 1000' else weight  # (whole: the letters are few)
        css.append(f'@font-face {{ font-family: "{fam} preview"; src: url("data:font/ttf;base64,{data}") format("truetype"); font-weight: {weight}; }}')
    open(PREVIEWS, 'w').write('\n'.join(css) + '\n')
    print(f'previews: {os.path.getsize(PREVIEWS) // 1024} KB; wrote {os.path.relpath(PREVIEWS, ROOT)}')


def main():
    core = core_ranges()
    css = ['/* Generated by scripts/subset-fonts.py: do not edit. Each bundled face is two files,',
           '   the core and the rest, by unicode-range, as the engine chains "Name", "Name~ext". */']
    total = [0, 0, 0]
    for fam, name, weight, style in FACES:
        src = source(name.removesuffix('-Light'))
        part = 'light' if name.endswith('-Light') else 'heavy' if fam in LIGHTER else None
        cmap = TTFont(src).getBestCmap()
        all_cps = set(cmap)
        core_cps = {c for c in all_cps if in_ranges(c, core)}
        ext_cps = all_cps - core_cps
        cut(src, os.path.join(OUT, name + '.ttf'), core_cps, part)
        cut(src, os.path.join(OUT, name + '.ext.ttf'), ext_cps, part)
        # the split loses nothing and changes no width
        w0, wc, we = widths(src), widths(os.path.join(OUT, name + '.ttf')), widths(os.path.join(OUT, name + '.ext.ttf'))
        assert set(wc) == core_cps and set(we) == ext_cps, name
        bad = [c for c in all_cps if (wc.get(c) if c in core_cps else we.get(c)) != w0[c]]
        assert not bad, f'{name}: widths differ for {bad[:5]}'
        sizes = [os.path.getsize(p) for p in (src, os.path.join(OUT, name + '.ttf'), os.path.join(OUT, name + '.ext.ttf'))]
        total = [t + s for t, s in zip(total, sizes)]
        print(f'{name:24s} {sizes[0] // 1024:5d} KB → core {sizes[1] // 1024:4d} KB + ext {sizes[2] // 1024:4d} KB  ({len(core_cps)} + {len(ext_cps)} characters)')
        core_range = ', '.join(f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}' for a, b in core)
        common = f'font-weight: {weight}; font-style: {style}; font-display: block;'
        css.append(f'@font-face {{ font-family: "{fam}"; src: url("/fonts/{name}.ttf") format("truetype"); {common} unicode-range: {core_range}; }}')
        if ext_cps:
            css.append(f'@font-face {{ font-family: "{fam}"; src: url("/fonts/{name}.ext.ttf") format("truetype"); {common} unicode-range: {compact(ext_cps)}; }}')
    open(CSS, 'w').write('\n'.join(css) + '\n')
    print(f'all: {total[0] // 1024} KB → {total[1] // 1024} KB core + {total[2] // 1024} KB ext; wrote {os.path.relpath(CSS, ROOT)}')
    previews()


if __name__ == '__main__':
    sys.exit(main())
