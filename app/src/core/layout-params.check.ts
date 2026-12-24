/** Checks that `LayoutParams` has the same fields as the engine's parameters. The JSON file is also
 *  read by a test of the engine (crates/engine/tests/layout-params.json). If a field is added,
 *  removed or renamed on one side only, type checking fails here, or that test fails. */
import type record from '../../../crates/engine/tests/layout-params.json';
import type { LayoutParams } from './types';

type Same<A, B> = [keyof A] extends [keyof B] ? ([keyof B] extends [keyof A] ? true : false) : false;
const sameFields: Same<LayoutParams, typeof record> = true;
void sameFields;
