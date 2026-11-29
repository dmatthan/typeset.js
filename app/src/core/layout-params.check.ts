/** The layout parameters' fields held to the engine's: `LayoutParams` has exactly the keys
 *  of the record the engine's test reads (crates/engine/tests/layout-params.json), so a field
 *  dropped, added or renamed on one side fails type checking here or that test there. */
import type record from '../../../crates/engine/tests/layout-params.json';
import type { LayoutParams } from './types';

type Same<A, B> = [keyof A] extends [keyof B] ? ([keyof B] extends [keyof A] ? true : false) : false;
const sameFields: Same<LayoutParams, typeof record> = true;
void sameFields;
