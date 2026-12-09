import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { sourceCodeUrl } from './src/lib/sourceUrl';

const root = import.meta.dirname;

/**
 * The commit this build is made from: `SOURCE_COMMIT` when set and not empty (Docker), else the Git checkout's HEAD,
 * but only when this directory is the top of that checkout and it has no uncommitted changes. Otherwise (a build
 * inside another repository, or a locally modified build) the commit would not name the code that runs (AGPL-3.0
 * §13), so the link falls back to the release tag or the repository.
 */
function buildCommit(): string | null {
  const fromEnv = process.env.SOURCE_COMMIT?.trim();
  if (fromEnv) return fromEnv;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    if (realpathSync(git('rev-parse', '--show-toplevel').trim()) !== realpathSync(root)) return null;
    if (git('status', '--porcelain').trim() !== '') return null;
    return git('rev-parse', 'HEAD').trim();
  } catch {
    return null;
  }
}

const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as { version: string; repository: { url: string } };
const sourceUrl = sourceCodeUrl({
  repositoryUrl: pkg.repository.url,
  commit: buildCommit(),
  version: pkg.version,
  changelog: readFileSync(resolve(root, 'CHANGELOG.md'), 'utf8'),
});

export default defineConfig({
  plugins: [react()],
  define: {
    // The footer's Source code link (AGPL-3.0 §13).
    __SOURCE_URL__: JSON.stringify(sourceUrl),
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rolldownOptions: {
      input: {
        main: resolve(root, 'index.html'),
        admin: resolve(root, 'admin.html'),
      },
    },
  },
  worker: {
    format: 'es',
  },
  server: {
    // `npm run dev` serves the UI; the API comes from `npm run dev:server` on port 8085.
    proxy: {
      '/api': 'http://localhost:8085',
    },
  },
});
