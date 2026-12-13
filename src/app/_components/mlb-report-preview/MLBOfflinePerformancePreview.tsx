import React from 'react';
import type { validateMLBOfflinePerformanceAggregation } from '@/prediction/mlb/mlb-offline-performance-aggregation-contract';

interface MLBOfflinePerformancePreviewProps {
  readonly result: ReturnType<typeof validateMLBOfflinePerformanceAggregation>;
}

interface MetricSectionProps {
  readonly name: string;
  readonly summary: Readonly<{
    resolvedCount: number;
    unresolvedCount: number;
    accuracy: number | null;
  }>;
}

function MetricSection({ name, summary }: MetricSectionProps) {
  return (
    <section aria-label={name} className="rounded-lg border p-4 space-y-3">
      <h2 className="text-lg font-semibold">{name}</h2>
      <dl className="space-y-2 text-sm">
        <div>
          <dt>Resolved</dt>
          <dd className="font-medium">{summary.resolvedCount}</dd>
        </div>
        <div>
          <dt>Unresolved</dt>
          <dd className="font-medium">{summary.unresolvedCount}</dd>
        </div>
        <div>
          <dt>Accuracy among resolved</dt>
          <dd className="font-medium">
            {summary.accuracy === null ? 'Unavailable — no resolved items' : String(summary.accuracy)}
          </dd>
        </div>
      </dl>
    </section>
  );
}

export function MLBOfflinePerformancePreview({ result }: MLBOfflinePerformancePreviewProps) {
  return (
    <article className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">Synthetic performance preview</h1>
        <p className="text-sm text-gray-600">
          Fictional fixtures only. Not recorded results or evidence of model performance.
        </p>
      </header>
      {result.ok ? (
        <>
          <dl>
            <dt className="text-sm">Grading records</dt>
            <dd className="text-xl font-semibold">{result.value.gradingCount}</dd>
          </dl>
          <p className="text-sm text-gray-600">Accuracy is shown on a 0–1 scale.</p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <MetricSection name="Single picks" summary={result.value.singlePickPerformance} />
            <MetricSection name="Multis" summary={result.value.multiPerformance} />
            <MetricSection name="Multi legs" summary={result.value.multiLegPerformance} />
          </div>
        </>
      ) : (
        <p>Synthetic input rejected. No performance summary is available.</p>
      )}
    </article>
  );
}
