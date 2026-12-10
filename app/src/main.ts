/** The app's page (index.html): the library and the reader. */
import { start } from './start';

await start(() => import('./volumen/ui/App.svelte'));
