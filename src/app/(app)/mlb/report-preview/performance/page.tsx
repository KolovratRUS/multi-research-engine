import React from 'react';
import { MLBOfflinePerformancePreview } from '@/app/_components/mlb-report-preview/MLBOfflinePerformancePreview';
import {
  buildMLBOfflinePerformanceAggregation,
  type MLBOfflinePerformanceAggregation,
} from '@/prediction/mlb/mlb-offline-performance-aggregation-contract';

// Static, wholly fictional source grading. Contract identifier strings are
// shared below; this route does not build recommendations or outcomes.
const gradingId =
  "535:fiction-release::2099-06-01::mlb-offline-prediction-slate-v1::offline-single-pick-reco" +
  "mmendation-set-v1::fiction-release::2099-06-01::mlb-offline-prediction-slate-v1::offline-s" +
  "ingle-pick-recommendation-set-v1::offline-candidate-set-v1::offline-multi-recommendation-s" +
  "et-v1::fiction-release::2099-06-01::mlb-offline-prediction-slate-v1::offline-single-pick-r" +
  "ecommendation-set-v1::offline-candidate-set-v1::offline-multi-recommendation-set-v1::offli" +
  "ne-multi-risk-guidance-set-v1::2099-06-01T13:00:00.000Z::offline-recommendation-bundle-v13" +
  "39:1:289:14:OFFICIAL_FINAL26:OFFICIAL_FINAL_GAME_WINNER14:fiction-game-a10:2099-06-0124:20" +
  "99-06-01T22:30:00.000Z14:fiction-home-a14:fiction-away-a1:31:014:fiction-home-a24:2099-06-" +
  "02T01:30:00.000Z14:fiction-source15:fiction-final-a24:2099-06-02T01:30:00.000Z::offline-of" +
  "ficial-final-game-outcome-v1::offline-official-final-game-outcome-set-v11:2477:104:fiction" +
  "-release::fiction-snapshot-a::offline-pregame-inference-v1::offline-single-pick-recommenda" +
  "tion-v17:CORRECT17:VERIFIED_PRESTART289:14:OFFICIAL_FINAL26:OFFICIAL_FINAL_GAME_WINNER14:f" +
  "iction-game-a10:2099-06-0124:2099-06-01T22:30:00.000Z14:fiction-home-a14:fiction-away-a1:3" +
  "1:014:fiction-home-a24:2099-06-02T01:30:00.000Z14:fiction-source15:fiction-final-a24:2099-" +
  "06-02T01:30:00.000Z::offline-official-final-game-outcome-v114:fiction-home-a::offline-sing" +
  "le-pick-grade-v1204:104:fiction-release::fiction-snapshot-b::offline-pregame-inference-v1:" +
  ":offline-single-pick-recommendation-v110:UNRESOLVED26:UNVERIFIED_MISSING_OUTCOME10:NO_OUTC" +
  "OME9:NO_WINNER::offline-single-pick-grade-v11:11778:347:fiction-release::2099-06-01::mlb-o" +
  "ffline-prediction-slate-v1::offline-single-pick-recommendation-set-v1::2::104:fiction-rele" +
  "ase::fiction-snapshot-a::offline-pregame-inference-v1::offline-single-pick-recommendation-" +
  "v1|104:fiction-release::fiction-snapshot-b::offline-pregame-inference-v1::offline-single-p" +
  "ick-recommendation-v1::offline-candidate-v110:UNRESOLVED1:2826:347:fiction-release::2099-0" +
  "6-01::mlb-offline-prediction-slate-v1::offline-single-pick-recommendation-set-v1::2::104:f" +
  "iction-release::fiction-snapshot-a::offline-pregame-inference-v1::offline-single-pick-reco" +
  "mmendation-v1|104:fiction-release::fiction-snapshot-b::offline-pregame-inference-v1::offli" +
  "ne-single-pick-recommendation-v1::offline-candidate-v1104:fiction-release::fiction-snapsho" +
  "t-a::offline-pregame-inference-v1::offline-single-pick-recommendation-v17:CORRECT17:VERIFI" +
  "ED_PRESTART289:14:OFFICIAL_FINAL26:OFFICIAL_FINAL_GAME_WINNER14:fiction-game-a10:2099-06-0" +
  "124:2099-06-01T22:30:00.000Z14:fiction-home-a14:fiction-away-a1:31:014:fiction-home-a24:20" +
  "99-06-02T01:30:00.000Z14:fiction-source15:fiction-final-a24:2099-06-02T01:30:00.000Z::offl" +
  "ine-official-final-game-outcome-v114:fiction-home-a::offline-multi-leg-grade-v1553:347:fic" +
  "tion-release::2099-06-01::mlb-offline-prediction-slate-v1::offline-single-pick-recommendat" +
  "ion-set-v1::2::104:fiction-release::fiction-snapshot-a::offline-pregame-inference-v1::offl" +
  "ine-single-pick-recommendation-v1|104:fiction-release::fiction-snapshot-b::offline-pregame" +
  "-inference-v1::offline-single-pick-recommendation-v1::offline-candidate-v1104:fiction-rele" +
  "ase::fiction-snapshot-b::offline-pregame-inference-v1::offline-single-pick-recommendation-" +
  "v110:UNRESOLVED26:UNVERIFIED_MISSING_OUTCOME10:NO_OUTCOME9:NO_WINNER::offline-multi-leg-gr" +
  "ade-v1::offline-multi-grade-v1::offline-recommendation-bundle-grading-v1";

const recommendationBundleId =
  "fiction-release::2099-06-01::mlb-offline-prediction-slate-v1::offline-single-pick-recommen" +
  "dation-set-v1::fiction-release::2099-06-01::mlb-offline-prediction-slate-v1::offline-singl" +
  "e-pick-recommendation-set-v1::offline-candidate-set-v1::offline-multi-recommendation-set-v" +
  "1::fiction-release::2099-06-01::mlb-offline-prediction-slate-v1::offline-single-pick-recom" +
  "mendation-set-v1::offline-candidate-set-v1::offline-multi-recommendation-set-v1::offline-m" +
  "ulti-risk-guidance-set-v1::2099-06-01T13:00:00.000Z::offline-recommendation-bundle-v1";

const outcomeSetId =
  "1:289:14:OFFICIAL_FINAL26:OFFICIAL_FINAL_GAME_WINNER14:fiction-game-a10:2099-06-0124:2099-" +
  "06-01T22:30:00.000Z14:fiction-home-a14:fiction-away-a1:31:014:fiction-home-a24:2099-06-02T" +
  "01:30:00.000Z14:fiction-source15:fiction-final-a24:2099-06-02T01:30:00.000Z::offline-offic" +
  "ial-final-game-outcome-v1::offline-official-final-game-outcome-set-v1";

const singlePickGradeId =
  "104:fiction-release::fiction-snapshot-a::offline-pregame-inference-v1::offline-single-pick" +
  "-recommendation-v17:CORRECT17:VERIFIED_PRESTART289:14:OFFICIAL_FINAL26:OFFICIAL_FINAL_GAME" +
  "_WINNER14:fiction-game-a10:2099-06-0124:2099-06-01T22:30:00.000Z14:fiction-home-a14:fictio" +
  "n-away-a1:31:014:fiction-home-a24:2099-06-02T01:30:00.000Z14:fiction-source15:fiction-fina" +
  "l-a24:2099-06-02T01:30:00.000Z::offline-official-final-game-outcome-v114:fiction-home-a::o" +
  "ffline-single-pick-grade-v1";

const singlePickGradeId2 =
  "104:fiction-release::fiction-snapshot-b::offline-pregame-inference-v1::offline-single-pick" +
  "-recommendation-v110:UNRESOLVED26:UNVERIFIED_MISSING_OUTCOME10:NO_OUTCOME9:NO_WINNER::offl" +
  "ine-single-pick-grade-v1";

const multiGradeId =
  "347:fiction-release::2099-06-01::mlb-offline-prediction-slate-v1::offline-single-pick-reco" +
  "mmendation-set-v1::2::104:fiction-release::fiction-snapshot-a::offline-pregame-inference-v" +
  "1::offline-single-pick-recommendation-v1|104:fiction-release::fiction-snapshot-b::offline-" +
  "pregame-inference-v1::offline-single-pick-recommendation-v1::offline-candidate-v110:UNRESO" +
  "LVED1:2826:347:fiction-release::2099-06-01::mlb-offline-prediction-slate-v1::offline-singl" +
  "e-pick-recommendation-set-v1::2::104:fiction-release::fiction-snapshot-a::offline-pregame-" +
  "inference-v1::offline-single-pick-recommendation-v1|104:fiction-release::fiction-snapshot-" +
  "b::offline-pregame-inference-v1::offline-single-pick-recommendation-v1::offline-candidate-" +
  "v1104:fiction-release::fiction-snapshot-a::offline-pregame-inference-v1::offline-single-pi" +
  "ck-recommendation-v17:CORRECT17:VERIFIED_PRESTART289:14:OFFICIAL_FINAL26:OFFICIAL_FINAL_GA" +
  "ME_WINNER14:fiction-game-a10:2099-06-0124:2099-06-01T22:30:00.000Z14:fiction-home-a14:fict" +
  "ion-away-a1:31:014:fiction-home-a24:2099-06-02T01:30:00.000Z14:fiction-source15:fiction-fi" +
  "nal-a24:2099-06-02T01:30:00.000Z::offline-official-final-game-outcome-v114:fiction-home-a:" +
  ":offline-multi-leg-grade-v1553:347:fiction-release::2099-06-01::mlb-offline-prediction-sla" +
  "te-v1::offline-single-pick-recommendation-set-v1::2::104:fiction-release::fiction-snapshot" +
  "-a::offline-pregame-inference-v1::offline-single-pick-recommendation-v1|104:fiction-releas" +
  "e::fiction-snapshot-b::offline-pregame-inference-v1::offline-single-pick-recommendation-v1" +
  "::offline-candidate-v1104:fiction-release::fiction-snapshot-b::offline-pregame-inference-v" +
  "1::offline-single-pick-recommendation-v110:UNRESOLVED26:UNVERIFIED_MISSING_OUTCOME10:NO_OU" +
  "TCOME9:NO_WINNER::offline-multi-leg-grade-v1::offline-multi-grade-v1";

const recommendationId =
  "fiction-release::fiction-snapshot-a::offline-pregame-inference-v1::offline-single-pick-rec" +
  "ommendation-v1";

const outcomeId =
  "14:OFFICIAL_FINAL26:OFFICIAL_FINAL_GAME_WINNER14:fiction-game-a10:2099-06-0124:2099-06-01T" +
  "22:30:00.000Z14:fiction-home-a14:fiction-away-a1:31:014:fiction-home-a24:2099-06-02T01:30:" +
  "00.000Z14:fiction-source15:fiction-final-a24:2099-06-02T01:30:00.000Z::offline-official-fi" +
  "nal-game-outcome-v1";

const recommendationId2 =
  "fiction-release::fiction-snapshot-b::offline-pregame-inference-v1::offline-single-pick-rec" +
  "ommendation-v1";

const candidateId =
  "fiction-release::2099-06-01::mlb-offline-prediction-slate-v1::offline-single-pick-recommen" +
  "dation-set-v1::2::104:" +
  recommendationId +
  "|104:" +
  recommendationId2 +
  "::offline-candidate-v1";

const legGradeId =
  "347:" +
  candidateId +
  "104:" +
  recommendationId +
  "7:CORRECT17:VERIFIED_PRESTART289:" +
  outcomeId +
  "14:fiction-home-a::offline-multi-leg-grade-v1";

const legGradeId2 =
  "347:" +
  candidateId +
  "104:" +
  recommendationId2 +
  "10:UNRESOLVED26:UNVERIFIED_MISSING_OUTCOME10:NO_OUTCOME9:NO_WINNER::offline-multi-leg-grad" +
  "e-v1";

const singlePickRecommendationSetId =
  "fiction-release::2099-06-01::mlb-offline-prediction-slate-v1::offline-single-pick-recommen" +
  "dation-set-v1";

const multiRecommendationSetId =
  singlePickRecommendationSetId +
  "::offline-candidate-set-v1::offline-multi-recommendation-set-v1";

const riskGuidanceSetId =
  multiRecommendationSetId +
  "::offline-multi-risk-guidance-set-v1";

const candidateSetId =
  singlePickRecommendationSetId +
  "::offline-candidate-set-v1";

const guidanceEntryId =
  candidateId +
  "::offline-risk-guidance-entry-v1";

const mixedGrading: MLBOfflinePerformanceAggregation['sourceGradings'][number] = {
  contractVersion: "mlb-offline-recommendation-bundle-grading-v1",
  sport: "MLB",
  target: "OFFICIAL_FINAL_GAME_WINNER",
  gradingId: gradingId,
  recommendationBundleId: recommendationBundleId,
  outcomeSetId: outcomeSetId,
  singlePickGradeCount: 2,
  singlePickGradeIds: [singlePickGradeId, singlePickGradeId2],
  multiGradeCount: 1,
  multiGradeIds: [multiGradeId],
  singlePickGrades: [
    {
      gradeId: singlePickGradeId,
      recommendationId: recommendationId,
      gameId: "fiction-game-a",
      officialDate: "2099-06-01",
      recommendedTeamId: "fiction-home-a",
      result: "CORRECT",
      eligibility: "VERIFIED_PRESTART",
      outcomeId: outcomeId,
      winnerTeamId: "fiction-home-a",
    },
    {
      gradeId: singlePickGradeId2,
      recommendationId: recommendationId2,
      gameId: "fiction-game-b",
      officialDate: "2099-06-01",
      recommendedTeamId: "fiction-home-b",
      result: "UNRESOLVED",
      eligibility: "UNVERIFIED_MISSING_OUTCOME",
      outcomeId: null,
      winnerTeamId: null,
    },
  ],
  multiGrades: [
    {
      gradeId: multiGradeId,
      candidateId: candidateId,
      result: "UNRESOLVED",
      legCount: 2,
      resolvedLegCount: 1,
      correctLegCount: 1,
      incorrectLegCount: 0,
      unresolvedLegCount: 1,
      legGradeIds: [legGradeId, legGradeId2],
      legGrades: [
        {
          gradeId: legGradeId,
          recommendationId: recommendationId,
          gameId: "fiction-game-a",
          officialDate: "2099-06-01",
          recommendedTeamId: "fiction-home-a",
          result: "CORRECT",
          eligibility: "VERIFIED_PRESTART",
          outcomeId: outcomeId,
          winnerTeamId: "fiction-home-a",
        },
        {
          gradeId: legGradeId2,
          recommendationId: recommendationId2,
          gameId: "fiction-game-b",
          officialDate: "2099-06-01",
          recommendedTeamId: "fiction-home-b",
          result: "UNRESOLVED",
          eligibility: "UNVERIFIED_MISSING_OUTCOME",
          outcomeId: null,
          winnerTeamId: null,
        },
      ],
    },
  ],
  sourceRecommendationBundle: {
    contractVersion: "mlb-offline-recommendation-bundle-v1",
    sport: "MLB",
    target: "OFFICIAL_FINAL_GAME_WINNER",
    targetEncoding: "HOME_WIN_1_AWAY_WIN_0",
    compositionPolicy: "ALL_VALIDATED_ARTIFACTS_V1",
    recommendationBundleId: recommendationBundleId,
    recommendedAt: "2099-06-01T13:00:00.000Z",
    singlePickRecommendationSetId: singlePickRecommendationSetId,
    multiRecommendationSetId: multiRecommendationSetId,
    riskGuidanceSetId: riskGuidanceSetId,
    sourceSinglePickRecommendationSet: {
      contractVersion: "mlb-offline-single-pick-recommendation-set-v1",
      sport: "MLB",
      target: "OFFICIAL_FINAL_GAME_WINNER",
      targetEncoding: "HOME_WIN_1_AWAY_WIN_0",
      recommendationSetId: singlePickRecommendationSetId,
      slateId: "fiction-release::2099-06-01::mlb-offline-prediction-slate-v1",
      releaseId: "fiction-release",
      modelId: "fiction-model",
      planId: "fiction-plan",
      matrixId: "fiction-matrix",
      configId: "fiction-config",
      manifestId: "fiction-manifest",
      algorithm: "L2_LOGISTIC_REGRESSION_BINARY_V1",
      decisionPolicy: "HOME_AT_OR_ABOVE_0_5_V1",
      officialDate: "2099-06-01",
      recommendationPolicy: "ALL_VALIDATED_PREDICTIONS_V1",
      orderPolicy: "MODEL_CONFIDENCE_DESC_GAME_ID_ASC_SNAPSHOT_ID_ASC_INFERENCE_ID_ASC_V1",
      recommendationCount: 2,
      recommendations: [
        {
          recommendationId: recommendationId,
          inferenceId: "fiction-release::fiction-snapshot-a::offline-pregame-inference-v1",
          snapshotId: "fiction-snapshot-a",
          gameId: "fiction-game-a",
          officialDate: "2099-06-01",
          dataCutoffAt: "2099-06-01T12:00:00.000Z",
          homeTeamId: "fiction-home-a",
          awayTeamId: "fiction-away-a",
          recommendedSide: "HOME",
          recommendedTeamId: "fiction-home-a",
          probabilities: {
            homeWinProbability: 0.75,
            awayWinProbability: 0.25,
          },
          modelConfidence: 0.75,
          modelUncertainty: 0.25,
        },
        {
          recommendationId: recommendationId2,
          inferenceId: "fiction-release::fiction-snapshot-b::offline-pregame-inference-v1",
          snapshotId: "fiction-snapshot-b",
          gameId: "fiction-game-b",
          officialDate: "2099-06-01",
          dataCutoffAt: "2099-06-01T12:00:00.000Z",
          homeTeamId: "fiction-home-b",
          awayTeamId: "fiction-away-b",
          recommendedSide: "HOME",
          recommendedTeamId: "fiction-home-b",
          probabilities: {
            homeWinProbability: 0.75,
            awayWinProbability: 0.25,
          },
          modelConfidence: 0.75,
          modelUncertainty: 0.25,
        },
      ],
    },
    sourceMultiRecommendationSet: {
      contractVersion: "mlb-offline-multi-recommendation-set-v1",
      sport: "MLB",
      target: "OFFICIAL_FINAL_GAME_WINNER",
      targetEncoding: "HOME_WIN_1_AWAY_WIN_0",
      multiRecommendationSetId: multiRecommendationSetId,
      candidateSetId: candidateSetId,
      selectionPolicy: "BEST_CANDIDATE_PER_LEG_COUNT_V1",
      sourceCandidateSet: {
        contractVersion: "mlb-offline-candidate-set-v1",
        sport: "MLB",
        target: "OFFICIAL_FINAL_GAME_WINNER",
        targetEncoding: "HOME_WIN_1_AWAY_WIN_0",
        candidateSetId: candidateSetId,
        recommendationSetId: singlePickRecommendationSetId,
        slateId: "fiction-release::2099-06-01::mlb-offline-prediction-slate-v1",
        releaseId: "fiction-release",
        modelId: "fiction-model",
        planId: "fiction-plan",
        matrixId: "fiction-matrix",
        configId: "fiction-config",
        manifestId: "fiction-manifest",
        algorithm: "L2_LOGISTIC_REGRESSION_BINARY_V1",
        decisionPolicy: "HOME_AT_OR_ABOVE_0_5_V1",
        officialDate: "2099-06-01",
        sourceRecommendationPolicy: "ALL_VALIDATED_PREDICTIONS_V1",
        candidatePolicy: "ALL_UNORDERED_2_AND_3_LEG_COMBINATIONS_V1",
        orderPolicy: "MINIMUM_CONFIDENCE_DESC_MEAN_CONFIDENCE_DESC_LEG_COUNT_ASC_CANDIDATE_ID_ASC_V1",
        sourceRecommendationCount: 2,
        sourceRecommendationIds: [recommendationId, recommendationId2],
        candidateCount: 1,
        candidates: [
          {
            candidateId: candidateId,
            legCount: 2,
            minimumLegConfidence: 0.75,
            meanLegConfidence: 0.75,
            maximumLegUncertainty: 0.25,
            legs: [
              {
                recommendationId: recommendationId,
                inferenceId: "fiction-release::fiction-snapshot-a::offline-pregame-inference-v1",
                snapshotId: "fiction-snapshot-a",
                gameId: "fiction-game-a",
                officialDate: "2099-06-01",
                dataCutoffAt: "2099-06-01T12:00:00.000Z",
                homeTeamId: "fiction-home-a",
                awayTeamId: "fiction-away-a",
                recommendedSide: "HOME",
                recommendedTeamId: "fiction-home-a",
                probabilities: {
                  homeWinProbability: 0.75,
                  awayWinProbability: 0.25,
                },
                modelConfidence: 0.75,
                modelUncertainty: 0.25,
              },
              {
                recommendationId: recommendationId2,
                inferenceId: "fiction-release::fiction-snapshot-b::offline-pregame-inference-v1",
                snapshotId: "fiction-snapshot-b",
                gameId: "fiction-game-b",
                officialDate: "2099-06-01",
                dataCutoffAt: "2099-06-01T12:00:00.000Z",
                homeTeamId: "fiction-home-b",
                awayTeamId: "fiction-away-b",
                recommendedSide: "HOME",
                recommendedTeamId: "fiction-home-b",
                probabilities: {
                  homeWinProbability: 0.75,
                  awayWinProbability: 0.25,
                },
                modelConfidence: 0.75,
                modelUncertainty: 0.25,
              },
            ],
          },
        ],
      },
      selectedRecommendationCount: 1,
      selectedRecommendationIds: [candidateId],
      selectedRecommendations: [
        {
          candidateId: candidateId,
          legCount: 2,
          minimumLegConfidence: 0.75,
          meanLegConfidence: 0.75,
          maximumLegUncertainty: 0.25,
          legs: [
            {
              recommendationId: recommendationId,
              inferenceId: "fiction-release::fiction-snapshot-a::offline-pregame-inference-v1",
              snapshotId: "fiction-snapshot-a",
              gameId: "fiction-game-a",
              officialDate: "2099-06-01",
              dataCutoffAt: "2099-06-01T12:00:00.000Z",
              homeTeamId: "fiction-home-a",
              awayTeamId: "fiction-away-a",
              recommendedSide: "HOME",
              recommendedTeamId: "fiction-home-a",
              probabilities: {
                homeWinProbability: 0.75,
                awayWinProbability: 0.25,
              },
              modelConfidence: 0.75,
              modelUncertainty: 0.25,
            },
            {
              recommendationId: recommendationId2,
              inferenceId: "fiction-release::fiction-snapshot-b::offline-pregame-inference-v1",
              snapshotId: "fiction-snapshot-b",
              gameId: "fiction-game-b",
              officialDate: "2099-06-01",
              dataCutoffAt: "2099-06-01T12:00:00.000Z",
              homeTeamId: "fiction-home-b",
              awayTeamId: "fiction-away-b",
              recommendedSide: "HOME",
              recommendedTeamId: "fiction-home-b",
              probabilities: {
                homeWinProbability: 0.75,
                awayWinProbability: 0.25,
              },
              modelConfidence: 0.75,
              modelUncertainty: 0.25,
            },
          ],
        },
      ],
    },
    sourceMultiRiskGuidanceSet: {
      contractVersion: "mlb-offline-multi-risk-guidance-set-v1",
      sport: "MLB",
      target: "OFFICIAL_FINAL_GAME_WINNER",
      targetEncoding: "HOME_WIN_1_AWAY_WIN_0",
      riskGuidanceSetId: riskGuidanceSetId,
      multiRecommendationSetId: multiRecommendationSetId,
      policy: "MODEL_CONFIDENCE_CONCENTRATION_RISK_UNITS_V1",
      sourceMultiRecommendationSet: {
        contractVersion: "mlb-offline-multi-recommendation-set-v1",
        sport: "MLB",
        target: "OFFICIAL_FINAL_GAME_WINNER",
        targetEncoding: "HOME_WIN_1_AWAY_WIN_0",
        multiRecommendationSetId: multiRecommendationSetId,
        candidateSetId: candidateSetId,
        selectionPolicy: "BEST_CANDIDATE_PER_LEG_COUNT_V1",
        sourceCandidateSet: {
          contractVersion: "mlb-offline-candidate-set-v1",
          sport: "MLB",
          target: "OFFICIAL_FINAL_GAME_WINNER",
          targetEncoding: "HOME_WIN_1_AWAY_WIN_0",
          candidateSetId: candidateSetId,
          recommendationSetId: singlePickRecommendationSetId,
          slateId: "fiction-release::2099-06-01::mlb-offline-prediction-slate-v1",
          releaseId: "fiction-release",
          modelId: "fiction-model",
          planId: "fiction-plan",
          matrixId: "fiction-matrix",
          configId: "fiction-config",
          manifestId: "fiction-manifest",
          algorithm: "L2_LOGISTIC_REGRESSION_BINARY_V1",
          decisionPolicy: "HOME_AT_OR_ABOVE_0_5_V1",
          officialDate: "2099-06-01",
          sourceRecommendationPolicy: "ALL_VALIDATED_PREDICTIONS_V1",
          candidatePolicy: "ALL_UNORDERED_2_AND_3_LEG_COMBINATIONS_V1",
          orderPolicy: "MINIMUM_CONFIDENCE_DESC_MEAN_CONFIDENCE_DESC_LEG_COUNT_ASC_CANDIDATE_ID_ASC_V1",
          sourceRecommendationCount: 2,
          sourceRecommendationIds: [recommendationId, recommendationId2],
          candidateCount: 1,
          candidates: [
            {
              candidateId: candidateId,
              legCount: 2,
              minimumLegConfidence: 0.75,
              meanLegConfidence: 0.75,
              maximumLegUncertainty: 0.25,
              legs: [
                {
                  recommendationId: recommendationId,
                  inferenceId: "fiction-release::fiction-snapshot-a::offline-pregame-inference-v1",
                  snapshotId: "fiction-snapshot-a",
                  gameId: "fiction-game-a",
                  officialDate: "2099-06-01",
                  dataCutoffAt: "2099-06-01T12:00:00.000Z",
                  homeTeamId: "fiction-home-a",
                  awayTeamId: "fiction-away-a",
                  recommendedSide: "HOME",
                  recommendedTeamId: "fiction-home-a",
                  probabilities: {
                    homeWinProbability: 0.75,
                    awayWinProbability: 0.25,
                  },
                  modelConfidence: 0.75,
                  modelUncertainty: 0.25,
                },
                {
                  recommendationId: recommendationId2,
                  inferenceId: "fiction-release::fiction-snapshot-b::offline-pregame-inference-v1",
                  snapshotId: "fiction-snapshot-b",
                  gameId: "fiction-game-b",
                  officialDate: "2099-06-01",
                  dataCutoffAt: "2099-06-01T12:00:00.000Z",
                  homeTeamId: "fiction-home-b",
                  awayTeamId: "fiction-away-b",
                  recommendedSide: "HOME",
                  recommendedTeamId: "fiction-home-b",
                  probabilities: {
                    homeWinProbability: 0.75,
                    awayWinProbability: 0.25,
                  },
                  modelConfidence: 0.75,
                  modelUncertainty: 0.25,
                },
              ],
            },
          ],
        },
        selectedRecommendationCount: 1,
        selectedRecommendationIds: [candidateId],
        selectedRecommendations: [
          {
            candidateId: candidateId,
            legCount: 2,
            minimumLegConfidence: 0.75,
            meanLegConfidence: 0.75,
            maximumLegUncertainty: 0.25,
            legs: [
              {
                recommendationId: recommendationId,
                inferenceId: "fiction-release::fiction-snapshot-a::offline-pregame-inference-v1",
                snapshotId: "fiction-snapshot-a",
                gameId: "fiction-game-a",
                officialDate: "2099-06-01",
                dataCutoffAt: "2099-06-01T12:00:00.000Z",
                homeTeamId: "fiction-home-a",
                awayTeamId: "fiction-away-a",
                recommendedSide: "HOME",
                recommendedTeamId: "fiction-home-a",
                probabilities: {
                  homeWinProbability: 0.75,
                  awayWinProbability: 0.25,
                },
                modelConfidence: 0.75,
                modelUncertainty: 0.25,
              },
              {
                recommendationId: recommendationId2,
                inferenceId: "fiction-release::fiction-snapshot-b::offline-pregame-inference-v1",
                snapshotId: "fiction-snapshot-b",
                gameId: "fiction-game-b",
                officialDate: "2099-06-01",
                dataCutoffAt: "2099-06-01T12:00:00.000Z",
                homeTeamId: "fiction-home-b",
                awayTeamId: "fiction-away-b",
                recommendedSide: "HOME",
                recommendedTeamId: "fiction-home-b",
                probabilities: {
                  homeWinProbability: 0.75,
                  awayWinProbability: 0.25,
                },
                modelConfidence: 0.75,
                modelUncertainty: 0.25,
              },
            ],
          },
        ],
      },
      guidanceEntryCount: 1,
      guidanceEntryIds: [guidanceEntryId],
      guidanceEntries: [
        {
          guidanceEntryId: guidanceEntryId,
          candidateId: candidateId,
          baseRiskUnits: 3,
          sharedRecommendationIds: [],
          overlapAdjustmentUnits: 0,
          portfolioCapAdjustmentUnits: 0,
          recommendedRiskUnits: 3,
        },
      ],
      portfolioTotalRiskUnits: 3,
    },
  },
  sourceOutcomeSet: {
    contractVersion: "mlb-offline-official-final-game-outcome-set-v1",
    sport: "MLB",
    target: "OFFICIAL_FINAL_GAME_WINNER",
    outcomeSetId: outcomeSetId,
    outcomeCount: 1,
    outcomeIds: [outcomeId],
    outcomes: [
      {
        outcomeId: outcomeId,
        status: "OFFICIAL_FINAL",
        target: "OFFICIAL_FINAL_GAME_WINNER",
        gameId: "fiction-game-a",
        officialDate: "2099-06-01",
        scheduledStartAt: "2099-06-01T22:30:00.000Z",
        homeTeamId: "fiction-home-a",
        awayTeamId: "fiction-away-a",
        homeRuns: 3,
        awayRuns: 0,
        winnerTeamId: "fiction-home-a",
        finalizedAt: "2099-06-02T01:30:00.000Z",
        source: {
          sourceName: "fiction-source",
          sourceRecordId: "fiction-final-a",
          fetchedAt: "2099-06-02T01:30:00.000Z",
        },
      },
    ],
  },
};

export default function MLBOfflinePerformancePage() {
  const result = buildMLBOfflinePerformanceAggregation({ gradings: [mixedGrading] });
  return (
    <main>
      <MLBOfflinePerformancePreview result={result} />
    </main>
  );
}
