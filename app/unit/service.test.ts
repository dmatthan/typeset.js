/** What the app says when the sharing service's answer breaks off (volumen/core/service.ts). */
import { expect, test, vi } from 'vitest';
import { fetchSealed, ServiceError } from '../src/volumen/core/service';

test('an answer that breaks off part way is said so, not as the browser has it', async () => {
  const broken = new ReadableStream({
    pull(c) {
      c.enqueue(new Uint8Array(9));
      c.error(new TypeError('network error'));
    },
  });
  vi.stubGlobal('fetch', async () => new Response(broken));
  await expect(fetchSealed('x')).rejects.toThrow(new ServiceError(0, 'The answer broke off on its way: try again.'));
});
