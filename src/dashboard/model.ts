import type { ResetDatabase } from "../storage/database.ts";
import {
  evaluatePrediction,
  evaluateTwentyFourHourBaseline,
  summarizeAccuracy,
} from "../metrics/accuracy.ts";

const LABEL_NAMES: Record<string, string> = {
  announced: "已预告",
  scheduled: "已定时",
  propagating: "传播中",
  confirmed: "已确认",
  issue: "问题说明",
  cancelled: "已取消",
};

export interface SourceRuntimeStatus {
  mode: "x_api" | "browser" | "reviewed_seed" | "degraded";
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  error: string | null;
}

export function buildDashboardModel(
  database: ResetDatabase,
  now = new Date(),
  runtime: SourceRuntimeStatus = {
    mode: "reviewed_seed",
    lastAttemptAt: null,
    lastSuccessAt: null,
    error: null,
  },
): object {
  const events = database.listEventSummaries().map((event) => {
    const labels = event.labels.split(",");
    return {
      id: event.event_id,
      firstSeenAt: event.first_seen_at,
      lastSeenAt: event.last_seen_at,
      confirmedAt: event.confirmed_at,
      evidenceCount: Number(event.evidence_count),
      labels: labels.map((label) => LABEL_NAMES[label] ?? label),
      status: event.confirmed_at ? "confirmed" : "unresolved",
      evidence: database.evidenceForEvent(event.event_id).map((item) => ({
        postId: item.source_post_id,
        authorHandle: item.author_handle,
        publishedAt: item.published_at,
        url: item.url,
        text: item.raw_text,
        label: LABEL_NAMES[item.human_label] ?? item.human_label,
      })),
    };
  });
  const evaluations = database.listPredictionEvaluations().map((row) =>
    evaluatePrediction({
      predictionId: row.prediction_id,
      earliestAt: row.earliest_at,
      latestAt: row.latest_at,
      observedAt: row.observed_at,
      confidence: row.confidence,
    }),
  );
  const accuracy = summarizeAccuracy(evaluations);
  const baselineAccuracy = summarizeAccuracy(database.listPredictionEvaluations().map((row) =>
    evaluateTwentyFourHourBaseline({
      predictionId: row.prediction_id,
      createdAt: row.created_at,
      observedAt: row.observed_at,
    })
  ));
  const lastConfirmed = events.find((event) => event.confirmedAt);
  const activePrediction = database.activePrediction();
  const activeExpired = activePrediction
    ? Date.parse(activePrediction.latest_at) < now.getTime()
    : false;
  const personalObservations = database.listPersonalObservations();

  return {
    generatedAt: now.toISOString(),
    source: {
      handle: "@thsottiaux",
      postCount: database.listPosts().length,
      eventCount: events.length,
      pendingReviewCount: database.pendingReviewCount(),
      ...runtime,
    },
    current: activePrediction ? {
      state: activeExpired ? "window_elapsed" : "active_window",
      headline: activeExpired ? "预测窗口已过，等待确认" : "检测到可信预测窗口",
      detail: activeExpired
        ? "预测快照保持不变，等待 Tibo 的完成确认后计算实际误差。"
        : `根据已审核的 Tibo 发言生成，置信度 ${Math.round(activePrediction.confidence * 100)}%。`,
      lastConfirmedAt: lastConfirmed?.confirmedAt ?? null,
      confidence: activePrediction.confidence,
      earliestAt: activePrediction.earliest_at,
      latestAt: activePrediction.latest_at,
      predictionId: activePrediction.prediction_id,
      eventId: activePrediction.event_id,
      evidenceCount: Number(activePrediction.evidence_count),
      algorithmVersion: activePrediction.algorithm_version,
    } : {
      state: "no_active_window",
      headline: "当前没有可信预测窗口",
      detail: "最近一条公开信息是重置已经传播完成。等待 Tibo 发布新的预告或时间承诺。",
      lastConfirmedAt: lastConfirmed?.confirmedAt ?? null,
      confidence: null,
      earliestAt: null,
      latestAt: null,
    },
    history: events,
    personal: {
      observationCount: personalObservations.length,
      observations: personalObservations.map((observation) => ({
        id: observation.observation_id,
        eventId: observation.event_id,
        observedAt: observation.observed_at,
        note: observation.note,
      })),
      accuracy: summarizeAccuracy([]),
      note: "个人重置只由用户确认记录，不从全球公告推断。",
    },
    accuracy,
    baselineAccuracy,
    evidencePolicy: {
      minimumSamples: 10,
      note: "至少 10 条可回测预测后才展示正式准确率。",
    },
  };
}
