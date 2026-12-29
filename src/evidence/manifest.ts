import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fromRoot, ROOT, UPSTREAM } from '../configuration/config.ts';
import type { DatasetName, Manifest } from '../models/types.ts';
import { readJson, sha256 } from '../utilities/files.ts';
import { datasetFiles, loadCases } from '../scenarios/loader.ts';

const TRACKED = ['healguard', '@playwright/test', 'ajv', 'typescript'];

export function currentCommit(): string | null {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return null; // a downloaded archive has no history
  }
}

/** Versions and checksums only: no user name, host name, path or environment variable. */
export function environmentFacts(): Pick<
  Manifest,
  'node' | 'platform' | 'dependencies' | 'commit' | 'upstream'
> {
  return {
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    dependencies: Object.fromEntries(
      TRACKED.map((name) => [
        name,
        readJson<{ version: string }>(fromRoot('node_modules', ...name.split('/'), 'package.json')).version,
      ]),
    ),
    commit: currentCommit(),
    upstream: {
      healenium: { repository: UPSTREAM.healenium.repository, commit: UPSTREAM.healenium.commit },
      healguard: { repository: UPSTREAM.healguard.repository, commit: UPSTREAM.healguard.commit },
    },
  };
}

export function datasetFacts(name: DatasetName): Manifest['datasets'][number] {
  const { version, cases } = loadCases(name);
  const own = datasetFiles(name)[0] ?? '';
  return { name, version, cases: cases.length, sha256: sha256(path.resolve(own)) };
}
