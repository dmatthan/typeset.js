/** A book on another site's page (embed.html; core/embed.ts): the reader alone, nothing of
 *  the app's own. */
import { start } from './start';

await start(() => import('./ui/Embed.svelte'));
