import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isReleasedVersion, repositoryWebUrl, sourceCodeUrl } from './sourceUrl';

const repositoryUrl = 'git+https://github.com/agtdarkshadow04/agt_screenshot_scanner.git';
const repository = 'https://github.com/agtdarkshadow04/agt_screenshot_scanner';
const sha = '8b40178c0ffee0123456789abcdef0123456789a';

describe('repositoryWebUrl', () => {
  it('turns package.json repository URLs into web URLs', () => {
    assert.equal(repositoryWebUrl(repositoryUrl), repository);
    assert.equal(repositoryWebUrl(`${repository}/`), repository);
  });

  it('refuses other schemes and credentials', () => {
    assert.equal(repositoryWebUrl('git@github.com:owner/repo.git'), null);
    assert.equal(repositoryWebUrl('ssh://github.com/owner/repo'), null);
    assert.equal(repositoryWebUrl('https://user:secret@github.com/owner/repo'), null);
  });
});

describe('isReleasedVersion', () => {
  it('is false for pre-releases and versions with an unreleased heading', () => {
    assert.equal(isReleasedVersion('0.1.0-beta.1', ''), false);
    assert.equal(isReleasedVersion('0.1.0', '## [0.1.0] - Unreleased\n'), false);
  });

  it('is true for a dated version', () => {
    assert.equal(isReleasedVersion('0.1.0', '## [0.2.0] - Unreleased\n\n## [0.1.0] - 2026-12-09\n'), true);
  });
});

describe('sourceCodeUrl', () => {
  it('links the commit when it is known', () => {
    assert.equal(sourceCodeUrl({ repositoryUrl, commit: sha.toUpperCase(), version: '0.1.0', changelog: '' }), `${repository}/tree/${sha}`);
  });

  it('links the tag of a released version without a commit', () => {
    assert.equal(sourceCodeUrl({ repositoryUrl, commit: '', version: '0.1.0', changelog: '## [0.1.0] - 2026-12-09' }), `${repository}/tree/v0.1.0`);
  });

  it('links the default branch for an unreleased version without a commit', () => {
    assert.equal(sourceCodeUrl({ repositoryUrl, commit: null, version: '0.1.0', changelog: '## [0.1.0] - Unreleased' }), repository);
    assert.equal(sourceCodeUrl({ repositoryUrl, commit: 'not a sha', version: '0.1.0', changelog: '## [0.1.0] - Unreleased' }), repository);
  });

  it('refuses a repository URL that is not http(s)', () => {
    assert.throws(() => sourceCodeUrl({ repositoryUrl: 'git@github.com:o/r.git', commit: sha, version: '0.1.0', changelog: '' }));
  });
});
