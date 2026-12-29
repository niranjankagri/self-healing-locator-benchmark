import { UPSTREAM } from '../configuration/config.ts';
import { isHealGuard, type Comparison, type PublicSummary } from './model.ts';

/** The id is fixed: a submission's own id could name the evaluator. */
export const PUBLIC_ID = 'healguard-original-18';

/** Copies the allowed fields one by one. A new private field stays private until someone adds it here. */
export function publicSummary(c: Comparison): PublicSummary {
  const { run, artifact, dataset } = c.reference;
  const tool = c.external?.submission.tool;
  const version = isHealGuard(tool?.name) ? tool?.version : undefined;
  return {
    schemaVersion: '2.0.0',
    id: PUBLIC_ID,
    status: c.status,
    synthetic: c.synthetic,
    subject: { repository: UPSTREAM.healenium.repository, commit: UPSTREAM.healenium.commit },
    benchmark: { run, artifact, dataset },
    externalVersion: version && /^\d+\.\d+\.\d+$/.test(version) ? version : null,
    rowsOutOfScope: c.external?.rows.filter((r) => r.scenarioId === null).length ?? 0,
    scenarios: c.scenarios.map((s) => ({
      scenarioId: s.scenarioId,
      title: s.title,
      truth: s.truth,
      benchmark: s.benchmark,
      external: s.external && { verdict: s.external.verdict, outcome: s.external.outcome },
      relation: s.relation,
      supportedByLabel: s.supportedByLabel,
      confirmedByPerson: s.basis === 'person',
      exclusions: s.exclusions,
    })),
    agreement: c.agreement,
    metrics: {
      benchmark: c.benchmark.all,
      common: c.common && { benchmark: c.common.benchmark, external: c.common.external },
    },
    errors: { benchmark: c.benchmark.errors, external: c.common?.errors ?? null },
  };
}
