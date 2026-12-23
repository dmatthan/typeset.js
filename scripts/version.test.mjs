// The release version (version.mjs), and the tag that names it: node --test scripts/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tagProblem } from './version.mjs';

test('a release tag is v and the version, nothing else', () => {
  assert.equal(tagProblem('v0.4.0', '0.4.0'), null);
  assert.match(tagProblem('v0.3.0', '0.4.0') ?? '', /0\.3\.0.*0\.4\.0/);
  assert.match(tagProblem('typeset.js-v0.4.0', '0.4.0') ?? '', /v0\.4\.0/);
});
