// @vitest-environment jsdom
import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import MLBOfflinePerformancePage from '@/app/(app)/mlb/report-preview/performance/page';
import { MLBOfflinePerformancePreview } from '@/app/_components/mlb-report-preview/MLBOfflinePerformancePreview';
import { buildMLBOfflinePerformanceAggregation } from '@/prediction/mlb/mlb-offline-performance-aggregation-contract';
import { buildMLBOfflineRecommendationBundleGrading } from '@/prediction/mlb/mlb-offline-recommendation-bundle-grading-contract';
import { buildMLBOfflinePredictionSlate } from '@/prediction/mlb/mlb-offline-prediction-slate-contract';
import { buildMLBOfflineSinglePickRecommendationSet } from '@/prediction/mlb/mlb-offline-single-pick-recommendation-contract';
import { buildMLBOfflineMultiCandidateSet } from '@/prediction/mlb/mlb-offline-multi-candidate-contract';
import { buildMLBOfflineMultiRecommendationSet } from '@/prediction/mlb/mlb-offline-multi-recommendation-contract';
import { buildMLBOfflineMultiRiskGuidanceSet } from '@/prediction/mlb/mlb-offline-multi-risk-guidance-contract';
import { buildMLBOfflineRecommendationBundle } from '@/prediction/mlb/mlb-offline-recommendation-bundle-contract';
import { buildMLBOfflineOfficialFinalGameOutcomeSet } from '@/prediction/mlb/mlb-offline-official-final-game-outcome-set-contract';

function accepted<T>(result: { ok: true; value: T } | { ok: false; issues: readonly unknown[] }): T {
  if (!result.ok) throw new Error(`Synthetic fixture rejected: ${JSON.stringify(result.issues)}`);
  return result.value;
}

function grading(outcome: 'correct' | 'incorrect' | 'missing') {
  const officialDate = '2099-06-01';
  const scheduledStartAt = '2099-06-01T22:30:00.000Z';
  const finalizedAt = '2099-06-02T01:30:00.000Z';
  const predictions = ['a', 'b'].map((slot) => ({
    contractVersion: 'mlb-offline-pregame-inference-v1',
    sport: 'MLB',
    target: 'OFFICIAL_FINAL_GAME_WINNER',
    targetEncoding: 'HOME_WIN_1_AWAY_WIN_0',
    inferenceId: `fiction-release::fiction-snapshot-${slot}::offline-pregame-inference-v1`,
    releaseId: 'fiction-release',
    modelId: 'fiction-model',
    planId: 'fiction-plan',
    matrixId: 'fiction-matrix',
    configId: 'fiction-config',
    manifestId: 'fiction-manifest',
    snapshotId: `fiction-snapshot-${slot}`,
    gameId: `fiction-game-${slot}`,
    officialDate,
    dataCutoffAt: '2099-06-01T12:00:00.000Z',
    algorithm: 'L2_LOGISTIC_REGRESSION_BINARY_V1',
    decisionPolicy: 'HOME_AT_OR_ABOVE_0_5_V1',
    homeTeamId: `fiction-home-${slot}`,
    awayTeamId: `fiction-away-${slot}`,
    probabilities: { homeWinProbability: 0.75, awayWinProbability: 0.25 },
    predictedSide: 'HOME',
    predictedTeamId: `fiction-home-${slot}`,
  }));
  const slate = accepted(buildMLBOfflinePredictionSlate(predictions));
  const picks = accepted(buildMLBOfflineSinglePickRecommendationSet(slate));
  const candidates = accepted(buildMLBOfflineMultiCandidateSet(picks));
  const multis = accepted(buildMLBOfflineMultiRecommendationSet(candidates));
  const risk = accepted(buildMLBOfflineMultiRiskGuidanceSet(multis));
  const bundle = accepted(buildMLBOfflineRecommendationBundle({
    singlePickRecommendationSet: picks,
    multiRecommendationSet: multis,
    multiRiskGuidanceSet: risk,
    recommendedAt: '2099-06-01T13:00:00.000Z',
  }));
  const homeRuns = outcome === "correct" ? 3 : 0;
  const awayRuns = outcome === "correct" ? 0 : 3;
  const winner = outcome === "correct" ? "fiction-home-a" : "fiction-away-a";
  const outcomeId = ["OFFICIAL_FINAL", "OFFICIAL_FINAL_GAME_WINNER", "fiction-game-a",
    officialDate, scheduledStartAt, "fiction-home-a", "fiction-away-a", String(homeRuns),
    String(awayRuns), winner, finalizedAt, "fiction-source", "fiction-final-a", finalizedAt,
  ].map((part) => `${part.length}:${part}`).join("") + "::offline-official-final-game-outcome-v1";
  const outcomes = outcome === 'missing' ? [] : [{
    outcomeId,
    status: 'OFFICIAL_FINAL',
    target: 'OFFICIAL_FINAL_GAME_WINNER',
    gameId: 'fiction-game-a',
    officialDate,
    scheduledStartAt,
    homeTeamId: 'fiction-home-a',
    awayTeamId: 'fiction-away-a',
    homeRuns,
    awayRuns,
    winnerTeamId: winner,
    finalizedAt,
    source: { sourceName: 'fiction-source', sourceRecordId: 'fiction-final-a', fetchedAt: finalizedAt },
  }];
  const outcomeSet = accepted(buildMLBOfflineOfficialFinalGameOutcomeSet({ outcomes }));
  return accepted(buildMLBOfflineRecommendationBundleGrading({ recommendationBundle: bundle, outcomeSet }));
}

const unavailable = 'Unavailable — no resolved items';
const regionNames = ['Single picks', 'Multis', 'Multi legs'] as const;

function assertHeading() {
  expect(screen.getByRole('heading', { level: 1, name: 'Synthetic performance preview' })).toBeVisible();
  expect(screen.getByText('Fictional fixtures only. Not recorded results or evidence of model performance.')).toBeVisible();
}

function assertGradingCount(expected: string) {
  const label = screen.getByText('Grading records', { selector: 'dt' });
  expect(label.nextElementSibling).toHaveTextContent(new RegExp(`^${expected}$`));
}

function assertMetrics(name: string, resolved: string, unresolved: string, accuracy: string) {
  const region = screen.getByRole('region', { name });
  const scope = within(region);
  expect(scope.getByRole('heading', { level: 2, name })).toBeVisible();
  const terms = [
    ['Resolved', resolved],
    ['Unresolved', unresolved],
    ['Accuracy among resolved', accuracy],
  ];
  for (const [label, value] of terms) {
    const term = scope.getByText(label, { selector: 'dt', exact: true });
    expect(term.closest('dl')).not.toBeNull();
    expect(term.nextElementSibling?.tagName).toBe('DD');
    expect(term.nextElementSibling?.textContent).toBe(value);
  }
}

function assertMixed() {
  assertHeading();
  expect(screen.getByText(/0–1 scale/)).toBeVisible();
  assertGradingCount('1');
  assertMetrics('Single picks', '1', '1', '1');
  assertMetrics('Multis', '0', '1', unavailable);
  assertMetrics('Multi legs', '1', '1', '1');
}

describe('synthetic MLB offline performance preview', () => {
  it('renders independently named metric groups from validated mixed gradings', () => {
    const result = buildMLBOfflinePerformanceAggregation({ gradings: [grading('correct')] });
    expect(result.ok).toBe(true);
    render(<MLBOfflinePerformancePreview result={result} />);
    assertMixed();
  });

  it('mounts the actual page with the mixed synthetic summary', () => {
    render(<MLBOfflinePerformancePage />);
    expect(screen.getByRole('main')).toBeVisible();
    assertMixed();
  });

  it('shows zeros for empty accepted counts without inventing accuracy', () => {
    const result = buildMLBOfflinePerformanceAggregation({ gradings: [] });
    expect(result.ok).toBe(true);
    render(<MLBOfflinePerformancePreview result={result} />);
    assertGradingCount('0');
    for (const name of regionNames) assertMetrics(name, '0', '0', unavailable);
  });

  it('distinguishes nonempty all-unresolved gradings from empty gradings', () => {
    const result = buildMLBOfflinePerformanceAggregation({ gradings: [grading('missing')] });
    expect(result.ok).toBe(true);
    render(<MLBOfflinePerformancePreview result={result} />);
    assertGradingCount('1');
    assertMetrics('Single picks', '0', '2', unavailable);
    assertMetrics('Multis', '0', '1', unavailable);
    assertMetrics('Multi legs', '0', '2', unavailable);
  });

  it('shows genuine zero accuracy with different multi and leg resolution counts', () => {
    const result = buildMLBOfflinePerformanceAggregation({ gradings: [grading('incorrect')] });
    expect(result.ok).toBe(true);
    render(<MLBOfflinePerformancePreview result={result} />);
    assertMetrics('Single picks', '1', '1', '0');
    assertMetrics('Multis', '1', '0', '0');
    assertMetrics('Multi legs', '1', '1', '0');
    expect(screen.queryByText(unavailable)).not.toBeInTheDocument();
  });

  it('renders a safe rejection without metrics or contract details', () => {
    const result = buildMLBOfflinePerformanceAggregation({ gradings: [{}] });
    if (result.ok) throw new Error('Expected actual contract rejection');
    const { container } = render(<MLBOfflinePerformancePreview result={result} />);
    assertHeading();
    expect(screen.getByText('Synthetic input rejected. No performance summary is available.')).toBeVisible();
    expect(screen.queryByText('Grading records')).not.toBeInTheDocument();
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(container.querySelector('dl')).toBeNull();
    for (const issue of result.issues) {
      expect(container.textContent).not.toContain(issue.code);
      expect(container.textContent).not.toContain(issue.message);
    }
  });
});

it('identifies the synthetic dashboard and its disclaimer together for assistive technology', () => {
  render(<MLBOfflinePerformancePage />);
  const dashboard = screen.getByRole('article', { name: 'Synthetic performance preview' });

  expect(dashboard).toHaveAccessibleDescription(
    'Fictional fixtures only. Not recorded results or evidence of model performance.',
  );
  for (const name of regionNames) {
    expect(within(dashboard).getByRole('region', { name })).toBeVisible();
  }
});
