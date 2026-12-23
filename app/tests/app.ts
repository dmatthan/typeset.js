/** The app around the reader: its library, where a book is opened from the shelf. */
import { type Page } from '@playwright/test';
import { laidOutWhole } from './fixtures';

/** The library with nothing kept but the sample. */
export async function library(p: Page) {
  await p.goto('/');
  await p.evaluate(() => localStorage.clear());
  await p.goto('/');
  await p.locator('.book[data-id]').first().waitFor();
}

/** The sample opened from the shelf, laid out whole. */
export async function openSample(p: Page) {
  await library(p);
  await p.locator('.book[data-id]').first().click();
  await laidOutWhole(p);
}

/** A book from the fixtures opened from the shelf (added first when it is not there). */
export async function openFile(p: Page, file: string, title: string) {
  await p.goto('/');
  await p.waitForSelector('.book[data-id]');
  const book = p.locator('.book[data-id]', { hasText: title }).first();
  if (!(await book.count())) await p.setInputFiles('input[type=file]', file);
  await book.click();
  await laidOutWhole(p);
}
