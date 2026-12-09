import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ConfigError, EDITABLE_SETTINGS, loadConfig, parseConfigText, resolveConfig } from '../config';

describe('config.yaml validation', () => {
  it('names the bad key for unknown keys and invalid values', () => {
    assert.throws(() => parseConfigText('server:\n  prot: 80\n'), (error: Error) =>
      error instanceof ConfigError && /server\.prot/.test(error.message));
    assert.throws(() => parseConfigText('site:\n  supportUrl: javascript:alert(1)\n'), /site\.supportUrl/);
    assert.throws(() => parseConfigText('backup:\n  maxEntries: 0\n'), /backup\.maxEntries/);
    assert.throws(() => parseConfigText('a: [\n'), /not valid YAML/);
    assert.throws(() => parseConfigText('- 1\n'), /mapping/);
  });

  it('refuses the keys of features this app does not have', () => {
    for (const text of ['submissions:\n  enabled: true\n', 'uploads:\n  maxImageBytes: 1\n', 'iam:\n  enabled: true\n',
      'altcha:\n  cost: 1000\n', 'migration:\n  maxEntries: 10\n']) {
      assert.throws(() => parseConfigText(text), ConfigError, text);
    }
  });

  it('uses defaults when the file is missing or empty', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'agt-config-'));
    const missing = loadConfig(path.join(dir, 'missing.yaml'));
    assert.equal(missing.rawText, null);
    assert.equal(missing.port, 8085);
    assert.equal(path.basename(missing.databaseFile), 'agt-screenshot-scanner.sqlite');
    writeFileSync(path.join(dir, 'config.yaml'), '# only comments\n');
    assert.deepEqual(loadConfig(path.join(dir, 'config.yaml')).file, {});
  });

  it('listens on loopback unless config.yaml or AGT_SCREENSHOT_SCANNER_SERVER_HOST says otherwise (CFG-2, SEC-4)', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'agt-config-'));
    const file = path.join(dir, 'config.yaml');
    assert.equal(resolveConfig({}, null, file, dir, {}).host, '127.0.0.1');
    assert.equal(resolveConfig({}, null, file, dir, { AGT_SCREENSHOT_SCANNER_SERVER_HOST: '0.0.0.0' }).host, '0.0.0.0');
    assert.equal(resolveConfig({ server: { host: '::1' } }, '', file, dir, { AGT_SCREENSHOT_SCANNER_SERVER_HOST: '0.0.0.0' }).host, '::1');
  });

  it('ships an example config that parses and documents every dashboard setting', () => {
    const text = readFileSync('config.example.yaml', 'utf8');
    const uncommented = text.split('\n').map((line) => line.replace(/^(\s*)# ?(?=[a-zA-Z]+:)/, '$1')).join('\n');
    parseConfigText(uncommented);
    for (const key of Object.keys(EDITABLE_SETTINGS)) {
      assert.ok(text.includes(`${key.split('.').pop()}:`), `${key} is documented`);
    }
  });
});
