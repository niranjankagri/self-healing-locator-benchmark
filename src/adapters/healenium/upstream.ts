import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fromRoot, UPSTREAM } from '../../configuration/config.ts';
import { listFiles, sha256 } from '../../utilities/files.ts';

export const UPSTREAM_DIR = fromRoot('.cache', 'upstream', 'healenium-self-healing-tests');

const git = (...args: string[]): string =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Checks out the Healenium project at the pinned commit, read-only for this benchmark: nothing is pushed or edited. */
export function checkoutUpstream(): string {
  if (!fs.existsSync(path.join(UPSTREAM_DIR, '.git'))) {
    fs.mkdirSync(UPSTREAM_DIR, { recursive: true });
    git('-C', UPSTREAM_DIR, 'init', '--quiet');
    git('-C', UPSTREAM_DIR, 'remote', 'add', 'origin', `${UPSTREAM.healenium.repository}.git`);
  }
  const head = (): string => {
    try {
      return git('-C', UPSTREAM_DIR, 'rev-parse', '--verify', 'HEAD').trim();
    } catch {
      return '';
    }
  };
  if (head() !== UPSTREAM.healenium.commit) {
    git('-C', UPSTREAM_DIR, 'fetch', '--quiet', '--depth', '1', 'origin', UPSTREAM.healenium.commit);
    git('-C', UPSTREAM_DIR, 'checkout', '--quiet', '--detach', 'FETCH_HEAD');
  }
  if (head() !== UPSTREAM.healenium.commit)
    throw new Error(`Upstream is not at ${UPSTREAM.healenium.commit}`);
  return UPSTREAM_DIR;
}

/** The copies in this repository must equal the files of the pinned commit. */
export function copyProblems(): string[] {
  const source = path.join(UPSTREAM_DIR, 'src', 'main', 'resources', 'shop');
  const copy = fromRoot('fixtures', 'toolbox-shop');
  const pairs = listFiles(source).map(
    (file) => [file, path.join(copy, path.relative(source, file))] as const,
  );
  pairs.push([
    path.join(UPSTREAM_DIR, 'src', 'test', 'resources', 'healing', 'approved-heals.json'),
    fromRoot('datasets', 'healenium', 'upstream', 'approved-heals.json'),
  ]);
  return pairs
    .filter(([a, b]) => !fs.existsSync(b) || sha256(a) !== sha256(b))
    .map(([a]) => `${path.relative(UPSTREAM_DIR, a)} differs from the copy in this repository`);
}
