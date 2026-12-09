import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isUuidV4, safeHttpUrl } from './validation';

describe('isUuidV4', () => {
  it('accepts only RFC 9562 version 4 UUIDs', () => {
    assert.equal(isUuidV4('3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c'), true);
    assert.equal(isUuidV4('3f2b8c1e-9d4a-1f6b-8a2c-1e5d7f9b0a3c'), false, 'version 1');
    assert.equal(isUuidV4('3f2b8c1e-9d4a-4f6b-ca2c-1e5d7f9b0a3c'), false, 'variant 110x');
    assert.equal(isUuidV4('abcd'), false);
  });
});

describe('safeHttpUrl', () => {
  it('keeps absolute http(s) URLs', () => {
    assert.equal(safeHttpUrl(' https://www.nms-agt.com/support '), 'https://www.nms-agt.com/support');
    assert.equal(safeHttpUrl('http://example.com'), 'http://example.com/');
  });

  it('refuses other schemes, credentials and relative URLs', () => {
    assert.equal(safeHttpUrl('javascript:alert(1)'), null);
    assert.equal(safeHttpUrl('https://user:pw@example.com'), null);
    assert.equal(safeHttpUrl('/support'), null);
    assert.equal(safeHttpUrl(''), null);
  });
});
