// `typeset.js/react`: the same exports as `typeset.js`, with JSX types for the elements (React and
// Next.js).
import type { HTMLAttributes, RefAttributes } from 'react';
import type { BookOptions, TypesetBook, TypesetLibrary, TypesetOpen } from './index.js';

export * from './index.js';

/** Converts an option's name to the attribute's: `lineSpacing` to `line-spacing`. */
type Written<S extends string> = S extends `${infer A}${infer Rest}`
  ? `${A extends Lowercase<A> ? A : `-${Lowercase<A>}`}${Written<Rest>}`
  : S;
// These types must not share a name with one of React's: inside the module declaration below,
// React's own would be used.
/** The options of `open()` as attributes, with `src` as a URL only. */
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
