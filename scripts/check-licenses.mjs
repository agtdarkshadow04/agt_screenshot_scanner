#!/usr/bin/env node
// Fails when a package in package-lock.json has a licence that AGPL-3.0-or-later code may not use (docs/PLAN.md §9).
// A licence joins these lists only with a reason in the pull request that adds it.
import { readFileSync } from 'node:fs';

/** SPDX IDs every package may have: all compatible with AGPL-3.0-or-later. */
const ALLOWED = new Set([
  'MIT', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'MPL-2.0', 'CC0-1.0', 'Unlicense',
  'BlueOak-1.0.0', 'Zlib',
  'LGPL-2.1-only', 'LGPL-2.1-or-later', 'LGPL-3.0-only', 'LGPL-3.0-or-later',
  'GPL-2.0-or-later', 'GPL-3.0-only', 'GPL-3.0-or-later', 'AGPL-3.0-only', 'AGPL-3.0-or-later',
]);
/** Extra SPDX IDs for dev-only packages, which are never bundled or served: caniuse-lite's browser data. */
const DEV_ALLOWED = new Set(['CC-BY-4.0']);

/** Splits an SPDX expression into tokens: IDs, `AND`, `OR`, `WITH` and parentheses. */
function tokenize(expression) {
  return expression.replace(/[()]/g, ' $& ').trim().split(/\s+/).filter(Boolean);
}

/** True when the SPDX expression is satisfiable with allowed IDs: `OR` needs one side, `AND` both. */
function licenseAllowed(expression, allowed) {
  const tokens = tokenize(expression);
  let position = 0;
  const primary = () => {
    const token = tokens[position++];
    if (token === '(') {
      const value = or();
      if (tokens[position++] !== ')') throw new Error(`unbalanced parentheses in "${expression}"`);
      return value;
    }
    if (token === undefined || ['AND', 'OR', 'WITH', ')'].includes(token)) throw new Error(`invalid SPDX expression "${expression}"`);
    if (tokens[position] === 'WITH') {
      position += 2;
      return false; // Licence exceptions are reviewed by hand.
    }
    return allowed.has(token.replace(/\+$/, '-or-later'));
  };
  const and = () => {
    let value = primary();
    while (tokens[position] === 'AND') {
      position += 1;
      value = primary() && value;
    }
    return value;
  };
  const or = () => {
    let value = and();
    while (tokens[position] === 'OR') {
      position += 1;
      value = and() || value;
    }
    return value;
  };
  const value = or();
  if (position !== tokens.length) throw new Error(`invalid SPDX expression "${expression}"`);
  return value;
}

function main() {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const problems = [];
  let checked = 0;
  for (const [location, entry] of Object.entries(lock.packages ?? {})) {
    if (location === '' || entry.link) continue;
    checked += 1;
    const name = location.replace(/^.*node_modules\//, '');
    const license = typeof entry.license === 'string' ? entry.license.trim() : '';
    if (!license) {
      problems.push(`${name}@${entry.version}: no licence in package-lock.json`);
      continue;
    }
    const allowed = entry.dev ? new Set([...ALLOWED, ...DEV_ALLOWED]) : ALLOWED;
    let ok = false;
    try {
      ok = licenseAllowed(license, allowed);
    } catch (error) {
      problems.push(`${name}@${entry.version}: ${error.message}`);
      continue;
    }
    if (!ok) problems.push(`${name}@${entry.version}: ${license}${entry.dev ? ' (dev)' : ''} is not on the allowlist`);
  }
  if (problems.length > 0) {
    process.stderr.write(`Licence check failed for ${problems.length} of ${checked} packages:\n${problems.map((line) => `  ${line}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`Licence check passed: ${checked} packages.\n`);
}

main();
