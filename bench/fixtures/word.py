"""Writes a Word file with a table that has a header row and cells across two columns and two rows, a
picture shown at half its size, and links to the web, to an element and to a bookmark.

    python3 bench/fixtures/word.py      needs LibreOffice
"""
import base64, os, struct, subprocess, tempfile, zlib

HERE = os.path.dirname(os.path.abspath(__file__))


def png(w, h):
    """A picture of two bands, light above and dark below."""
    rows = b''.join(b'\0' + (b'\xcf\xd8\xdc' if y < h * 2 // 3 else b'\x37\x47\x4f') * w for y in range(h))
    part = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    head = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
    return b'\x89PNG\r\n\x1a\n' + part(b'IHDR', head) + part(b'IDAT', zlib.compress(rows, 9)) + part(b'IEND', b'')


PICTURE = 'data:image/png;base64,' + base64.b64encode(png(960, 560)).decode()
HTML = f'''<html><head><meta charset="utf-8"><title>The Pilot’s Book</title><meta name="author" content="Ada Morrow"></head><body>
<h1><a name="harbour"></a>The Harbour</h1>
<p>The depths are from <a href="https://example.org/survey?year=1901&sheet=2">the survey</a>; for the open water, see <a href="#sea">the next chapter</a>.</p>
<table border="1">
<thead><tr><th>Mark</th><th colspan="2">Depth</th></tr></thead>
<tr><td rowspan="2">North pier</td><td>9 m</td><td>at high water</td></tr>
<tr><td>4 m</td><td>at low water</td></tr>
</table>
<p>Seen from the quay:</p>
<p><img src="{PICTURE}" width="480" height="280" alt="The harbour at dusk"></p>
<h1><a name="sea"></a>The Sea</h1>
<p>Beyond the bar there is nothing to measure. Go back to <a href="#harbour">the harbour</a>.</p>
</body></html>'''

with tempfile.TemporaryDirectory() as d:
    src = os.path.join(d, 'word.html')
    open(src, 'w', encoding='utf-8').write(HTML)
    subprocess.run(['soffice', '--headless', '--convert-to', 'docx:MS Word 2007 XML', '--outdir', HERE, src], check=True, capture_output=True)
print('wrote', os.path.join(HERE, 'word.docx'))
