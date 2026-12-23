// The elements as a React site writes them (compiled by scripts/lint.sh; not published).
import { useRef } from 'react';
import { open, type TypesetBook } from './react.js';

export function Page() {
  const book = useRef<TypesetBook>(null);
  return (
    <main>
      <typeset-book
        ref={book}
        src="/a.epub"
        className="b"
        line-spacing={1.4}
        end-href="/shop"
        columns={2}
        remember
        back
      />
      <typeset-open src="/a.epub" cover="/a.jpg" onClick={() => open({ src: '/a.epub' })}>
        <button>Read</button>
      </typeset-open>
      <typeset-library src="/books.json" ui="minimal" paper="page" />
      {/* @ts-expect-error: which chapters is for one book to say */}
      <typeset-library src="/books.json" chapters="3" />
      {/* @ts-expect-error: a book has an address */}
      <typeset-book />
      {/* @ts-expect-error: a file is no attribute (`load()` takes one) */}
      <typeset-book src={new Blob()} />
      {/* @ts-expect-error: as HTML has it, line-spacing */}
      <typeset-book src="/a.epub" lineSpacing={1.4} />
      {/* @ts-expect-error: not a size it takes */}
      <typeset-book src="/a.epub" size="large" />
    </main>
  );
}
