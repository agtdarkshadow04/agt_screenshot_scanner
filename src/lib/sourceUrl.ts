/**
 * The footer's Source code link (AGPL-3.0 §13, docs/PLAN.md §9). The build computes it once and writes it into the
 * bundle as `__SOURCE_URL__` (vite.config.ts), so a build between releases or a modified fork links to its own code.
 * Pure, so the rules have tests.
 */

/** `git+https://github.com/owner/repo.git` → `https://github.com/owner/repo`. Null for anything but http(s). */
export function repositoryWebUrl(repositoryUrl: string): string | null {
  const trimmed = repositoryUrl.trim().replace(/^git\+/, '').replace(/\.git$/, '').replace(/\/+$/, '');
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password) return null;
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/** A version counts as released when it has no pre-release suffix and the CHANGELOG has no unreleased heading for it. */
export function isReleasedVersion(version: string, changelog: string): boolean {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;
  const escaped = version.replaceAll('.', '\\.');
  return !new RegExp(`^## \\[${escaped}\\] - Unreleased\\s*$`, 'm').test(changelog);
}

export interface SourceUrlInput {
  /** `repository.url` of `package.json`. */
  repositoryUrl: string;
  /** The commit the build is made from: `SOURCE_COMMIT` when set and not empty, else `git rev-parse HEAD`, else null. */
  commit: string | null;
  version: string;
  changelog: string;
}

/**
 * `<repository>/tree/<commit>` when the commit is known; otherwise the version's tag when the version is released,
 * and the repository itself (its default branch) when it is not, so the link never names a tag that doesn't exist.
 */
export function sourceCodeUrl({ repositoryUrl, commit, version, changelog }: SourceUrlInput): string {
  const repository = repositoryWebUrl(repositoryUrl);
  if (!repository) throw new Error(`package.json repository.url is not an http(s) URL: ${repositoryUrl}`);
  const sha = commit?.trim() ?? '';
  if (/^[0-9a-f]{7,64}$/i.test(sha)) return `${repository}/tree/${sha.toLowerCase()}`;
  if (isReleasedVersion(version, changelog)) return `${repository}/tree/v${version}`;
  return repository;
}
