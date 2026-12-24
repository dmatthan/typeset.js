/** The URL of the folder that has fonts/, hyph/ and ui/. In a build it is the folder above assets/,
 *  which has all the scripts, including the engine's worker. In development it is the root of the
 *  dev server. The reader can therefore be served from any folder of a site. */
export const ROOT = import.meta.env.DEV
  ? new URL('/', location.href).href
  : new URL(/* @vite-ignore */ '../', import.meta.url).href;
export const at = (path: string) => ROOT + path.replace(/^\//, '');
