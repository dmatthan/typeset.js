/** Small EPUBs made for a test. */
import { crc32 } from 'node:zlib';

/** A book in Hebrew. Its spine says that the pages turn from right to left. */
export const hebrew = () =>
  epubOf(
    'בראשית',
    '<dc:language>he</dc:language>',
    [1, 2, 3, 4, 5, 6].map(
      i => `<h1>פרק ${i}</h1>` + '<p>בראשית ברא אלהים את השמים ואת הארץ והארץ היתה תהו ובהו.</p>'.repeat(60),
    ),
    'page-progression-direction="rtl"',
  );

/** A story in Arabic, a script whose letters join. No two paragraphs are the same. */
export const arabic = () => {
  const words =
    'كان في قديم الزمان تاجر يسافر بين المدن يحمل الكتب من بلد إلى بلد وكان يقرأ في الطريق كل ليلة فإذا وصل إلى مدينة جديدة حكى لأهلها ما قرأ'.split(
      ' ',
    );
  const said = (n: number) => Array.from({ length: 40 + (n % 17) }, (_, i) => words[(i * 7 + n * 11) % words.length]);
  return epubOf(
    'حكاية',
    '<dc:language>ar</dc:language>',
    [1, 2, 3].map(
      i => `<h1>${i}</h1>` + Array.from({ length: 40 }, (_, n) => `<p>${said(i * 40 + n).join(' ')}.</p>`).join(''),
    ),
    'page-progression-direction="rtl"',
  );
};

/** A story in Korean. In most fonts its syllables are narrower than Chinese characters. */
export const korean = () => {
  const words =
    '옛날 어느 마을에 책을 좋아하는 상인이 살았다 그는 도시와 도시를 오가며 이야기를 모았고 밤마다 등불 아래에서 그것을 읽었다 새로운 곳에 닿으면 사람들에게 들려주었다'.split(
      ' ',
    );
  const said = (n: number) => Array.from({ length: 40 + (n % 17) }, (_, i) => words[(i * 7 + n * 11) % words.length]);
  return epubOf(
    '이야기',
    '<dc:language>ko</dc:language>',
    [1, 2, 3].map(
      i => `<h1>${i}</h1>` + Array.from({ length: 40 }, (_, n) => `<p>${said(i * 40 + n).join(' ')}.</p>`).join(''),
    ),
  );
};

/** An EPUB with one file for each of `pages`, which are the contents of `<body>`. `meta` is added
 *  to the metadata, and `spine` is the attributes of `<spine>`. */
export function epubOf(title: string, meta: string, pages: string[], spine = ''): Buffer {
  const each = (f: (i: number) => string) => pages.map((_, i) => f(i)).join('');
  return zipOf([
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', '<container><rootfiles><rootfile full-path="b.opf"/></rootfiles></container>'],
    [
      'b.opf',
      `<package><metadata><dc:title>${title}</dc:title>${meta}</metadata>
       <manifest>${each(i => `<item id="p${i}" href="p${i}.xhtml" media-type="application/xhtml+xml"/>`)}</manifest>
       <spine ${spine}>${each(i => `<itemref idref="p${i}"/>`)}</spine></package>`,
    ],
    ...pages.map((b, i): [string, string] => [`p${i}.xhtml`, `<html><body>${b}</body></html>`]),
  ]);
}

/** A zip archive of these files, not compressed. */
export function zipOf(files: [string, string][]): Buffer {
  const parts: Buffer[] = [],
    list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text);
    // The fields that the local header and the central directory share: version, flags, method,
    // time, date, CRC-32, compressed size, full size, and the lengths of the name and the extra
    // field.
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt32LE(crc32(data), 10);
    about.writeUInt32LE(data.length, 14);
    about.writeUInt32LE(data.length, 18);
    about.writeUInt16LE(name.length, 22);
    const where = Buffer.alloc(14);
    where.writeUInt32LE(at, 10);
    const local = Buffer.concat([Buffer.from('PK\x03\x04'), about, Buffer.from(name), data]);
    list.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\0'), about, where, Buffer.from(name)]));
    parts.push(local);
    at += local.length;
  }
  const dir = Buffer.concat(list),
    end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4);
  end.writeUInt16LE(files.length, 6);
  end.writeUInt32LE(dir.length, 8);
  end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, dir, Buffer.from('PK\x05\x06'), end]);
}
