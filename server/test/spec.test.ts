import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

// docs/agt-webapp-spec.md is a pinned copy of the spec's tag v8.1.0 and is never edited (SPEC-2).
const SPEC_SHA256 = 'c048306df703989094d2ae77adbe69ec0c615b269e001277912270fb91c4718d';

describe('pinned spec copy (SPEC-2)', () => {
  it('is byte-identical to agt-webapp-spec.md at v8.1.0', () => {
    const text = readFileSync('docs/agt-webapp-spec.md');
    assert.equal(createHash('sha256').update(text).digest('hex'), SPEC_SHA256);
    assert.match(text.toString('utf8'), /\| \*\*Spec version\*\* \| 8\.1\.0 \|/);
  });
});
