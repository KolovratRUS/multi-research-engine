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
    <section aria-label={name} className="min-w-0 rounded-xl border border-[#354359] bg-[#222F43] p-4 sm:p-5">
      <h2 className="text-lg font-semibold tracking-tight">{name}</h2>
      <dl className="mt-5 grid grid-cols-2 gap-4 text-sm leading-5">
        <div>
          <dt className="text-[#93A4BC]">Resolved</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums">{summary.resolvedCount}</dd>
        </div>
        <div>
          <dt className="text-[#93A4BC]">Unresolved</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums">{summary.unresolvedCount}</dd>
        </div>
        <div className="col-span-2 border-t border-[#354359] pt-4">
          <dt className="text-[#93A4BC]">Accuracy among resolved</dt>
          {summary.accuracy === null ? (
            <dd className="mt-1 font-medium text-[#F1F5FB]">Unavailable — no resolved items</dd>
          ) : (
            <dd className="mt-1 text-lg font-semibold tabular-nums text-[#7DA6FF]">{String(summary.accuracy)}</dd>
          )}
        </div>
      </dl>
    </section>
  );
}

export function MLBOfflinePerformancePreview({ result }: MLBOfflinePerformancePreviewProps) {
  const headingId = React.useId();
  const disclaimerId = React.useId();

  return (
    <article
      aria-labelledby={headingId}
      aria-describedby={disclaimerId}
      className="mx-auto my-3 w-[calc(100%_-_1.5rem)] max-w-7xl space-y-6 rounded-2xl border border-[#354359] bg-[#151E2D] p-4 text-[#F1F5FB] [overflow-wrap:anywhere] sm:my-6 sm:w-[calc(100%_-_3rem)] sm:p-8 lg:p-10"
    >
      <header className="space-y-3 border-b border-[#354359] pb-5 sm:pb-6">
        <h1 id={headingId} className="text-2xl font-semibold tracking-tight sm:text-4xl">
          Synthetic performance preview
        </h1>
        <p id={disclaimerId} className="max-w-prose text-sm leading-6 text-[#93A4BC]">
          Fictional fixtures only. Not recorded results or evidence of model performance.
        </p>
      </header>
      {result.ok ? (
        <>
          <div className="flex flex-col gap-2 rounded-xl border border-[#354359] bg-[#222F43] px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5">
            <dl className="flex flex-wrap items-baseline gap-x-3">
              <dt className="text-sm text-[#93A4BC]">Grading records</dt>
              <dd className="text-2xl font-semibold tabular-nums text-[#7DA6FF]">{result.value.gradingCount}</dd>
            </dl>
            <p className="text-sm text-[#93A4BC]">Accuracy is shown on a 0–1 scale.</p>
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <MetricSection name="Single picks" summary={result.value.singlePickPerformance} />
            <MetricSection name="Multis" summary={result.value.multiPerformance} />
            <MetricSection name="Multi legs" summary={result.value.multiLegPerformance} />
          </div>
        </>
      ) : (
        <p className="rounded-xl border border-[#354359] bg-[#222F43] p-4 text-sm leading-6">
          Synthetic input rejected. No performance summary is available.
        </p>
      )}
    </article>
  );
}
