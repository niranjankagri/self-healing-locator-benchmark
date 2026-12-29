import type { Ratio } from '../metrics/metrics.ts';
import type { DatasetName } from '../models/types.ts';

export const DATASET_LABELS: Record<DatasetName, string> = {
  original: 'Original (18 reviewed Healenium heals)',
  'healenium-extended': "Healenium's own heals on the benchmark pages",
  extended: 'Extended (synthetic proposals)',
  holdout: 'Holdout (synthetic proposals)',
};

/** Always the raw counts beside the percentage; no percentage without a denominator. */
export const share = (r: Ratio): string =>
  r.value === null ? 'n/a (0 cases)' : `${(r.value * 100).toFixed(1)} % (${r.numerator}/${r.denominator})`;

export const interval = (r: Ratio): string =>
  r.low === null || r.high === null ? 'n/a' : `${(r.low * 100).toFixed(0)}-${(r.high * 100).toFixed(0)} %`;

export const number = (value: number | null): string => (value === null ? 'n/a' : value.toFixed(3));

export function table(header: string[], rows: (string | number)[][]): string {
  const cell = (v: string | number): string => String(v).replaceAll('|', '\\|').replaceAll('\n', ' ');
  return [header, header.map(() => '---'), ...rows].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n');
}
