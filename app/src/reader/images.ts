/** The pictures of the open book: their URLs, which are read from IndexedDB, and the pictures made
 *  from the XHTML of rich blocks (rich.ts). */
import type { BookData, Core } from '../core/types';
import { RICH, measureRich, richURL } from './rich';

export class BookImages {
  /** The XHTML of rich blocks, by image index. */
  private rich = new Map<number, string>();
  private urls = new Map<number, string>();

  constructor(
    private core: Core,
    private book: () => BookData,
  ) {}

  private async richOf(book: BookData, i: number): Promise<string> {
    let t = this.rich.get(i);
    if (t === undefined) {
      t = new TextDecoder().decode(await this.core.imageBytes(book.id, i));
      this.rich.set(i, t);
    }
    return t;
  }

  /** Measures the rich blocks, which are laid out as images of the size that the browser draws them
   *  at. This is done the first time the book opens, and the sizes are stored with the book. */
  async measure(book: BookData) {
    const todo = book.images.map((im, i) => [im, i] as const).filter(([im]) => im[3] === RICH && (!im[0] || !im[1]));
    if (!todo.length) return;
    const measured = await measureRich(await Promise.all(todo.map(([, i]) => this.richOf(book, i))));
    const sizes = todo.map(([im, i], n): [number, number, number] => {
      const { w, h } = measured[n];
      im[0] = w;
      im[1] = h;
      return [i, w, h];
    });
    await this.core.setImageSizes(book.id, sizes);
  }

  /** The URL of image `i`, or an empty string if it is not known yet. It is then requested, and set
   *  on the image elements when it arrives. */
  src = (i: number): string => {
    if (i < 0) return '';
    const hit = this.urls.get(i);
    if (hit !== undefined) return hit;
    const book = this.book(),
      im = book.images[i];
    const u =
      im?.[3] === RICH
        ? this.richOf(book, i).then(t => richURL(t, im[0] || 600, im[1] || 400))
        : this.core.imageURL(book.id, i);
    this.urls.set(i, '');
    void u.then(
      url => {
        this.urls.set(i, url);
        for (const img of document.querySelectorAll<HTMLImageElement>(`img[data-i="${i}"]`)) img.src = url;
      },
      // It is requested again when the image is next drawn.
      () => this.urls.delete(i),
    );
    return '';
  };
}
