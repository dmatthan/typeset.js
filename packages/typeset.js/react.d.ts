// `import 'typeset.js/react'` is `import 'typeset.js'`, and the elements known to JSX with it
// (React and Next.js).
import type { HTMLAttributes, RefAttributes } from 'react';
import type { BookOptions, TypesetBook, TypesetLibrary, TypesetOpen } from './index.js';

export * from './index.js';

/** A name as HTML has it: `lineSpacing`, `line-spacing`. */
type Written<S extends string> = S extends `${infer A}${infer Rest}`
  ? `${A extends Lowercase<A> ? A : `-${Lowercase<A>}`}${Written<Rest>}`
  : S;
// (names React has not: inside its module, below, its own come first)
/** What `open()` takes, as the elements' attributes: all but a file. */
type BookAttributes = { src: string } & {
  [K in keyof Omit<BookOptions, 'src' | 'name'> as Written<K>]: BookOptions[K];
};
type BookTag<T, Own> = Own & Omit<HTMLAttributes<T>, keyof Own> & RefAttributes<T>;

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'typeset-book': BookTag<TypesetBook, BookAttributes & { back?: string | boolean }>;
      'typeset-open': BookTag<TypesetOpen, BookAttributes & { cover?: string }>;
      'typeset-library': BookTag<TypesetLibrary, Omit<BookAttributes, 'chapters' | 'end-href' | 'end-label'>>;
    }
  }
}
