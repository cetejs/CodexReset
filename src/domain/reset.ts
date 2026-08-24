export const RESET_LABELS = [
  "rumored",
  "announced",
  "scheduled",
  "propagating",
  "confirmed",
  "cancelled",
  "issue",
  "irrelevant",
] as const;

export type ResetLabel = (typeof RESET_LABELS)[number];

export interface ResetAssessment {
  label: ResetLabel;
  confidence: number;
  reason: string;
}

export interface SourcePost {
  source: "x" | "manual";
  sourcePostId: string;
  authorHandle: string;
  publishedAt: string;
  url: string;
  text: string;
  eventId: string | null;
  humanLabel: ResetLabel;
}

export interface HistoryAudit {
  postCount: number;
  eventCount: number;
  resolvedEventCount: number;
  irrelevantCount: number;
  duplicatePostIds: string[];
  invalidRows: Array<{ sourcePostId: string; reason: string }>;
  accuracyStatus: "insufficient_evidence" | "eligible";
}

export function classifyResetText(text: string): ResetLabel {
  const value = text.toLowerCase();

  if (/don['’]t say reset/.test(value)) return "irrelevant";
  if (/cancel(?:led|ed)|won['’]t (?:land|happen)/.test(value)) return "cancelled";
  if (/has been propagated|has landed|have reset|(?:has|have) been reset/.test(value)) {
    return "confirmed";
  }
  if (/landing in|roll(?:ing)? out|propagat(?:ing|ion)/.test(value)) {
    return "propagating";
  }
  if (/by \d|around \d|at \d|next hour/.test(value)) return "scheduled";
  if (/will (?:credit|reset|land)|reset for every|surprise for you tomorrow/.test(value)) {
    return "announced";
  }
  if (/rate limits|usage limits|usage is draining|cache hit rate/.test(value)) {
    return "issue";
  }
  if (/\breset\b/.test(value)) return "rumored";
  return "irrelevant";
}

export function assessResetText(text: string): ResetAssessment {
  const label = classifyResetText(text);
  const value = text.toLowerCase();
  if (label === "confirmed") {
    return { label, confidence: 0.98, reason: "包含明确的完成或已传播表述" };
  }
  if (label === "cancelled") {
    return { label, confidence: 0.96, reason: "包含明确的取消或不会发生表述" };
  }
  if (label === "scheduled") {
    const explicitClock = /\b(?:by|at|around)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:pst|pdt)?\b/.test(value);
    return {
      label,
      confidence: explicitClock ? 0.94 : 0.84,
      reason: explicitClock ? "包含明确时间承诺" : "包含相对时间承诺",
    };
  }
  if (label === "propagating") {
    return { label, confidence: 0.9, reason: "包含正在落地或传播中的表述" };
  }
  if (label === "announced") {
    return { label, confidence: 0.8, reason: "包含未来重置承诺但时间范围较宽" };
  }
  if (label === "issue") {
    return { label, confidence: 0.72, reason: "讨论限额或用量问题，可能不代表重置事件" };
  }
  if (label === "rumored") {
    return { label, confidence: 0.5, reason: "提到重置但缺少明确状态" };
  }
  return { label, confidence: 0.99, reason: "未发现可操作的重置信号" };
}

export function auditHistory(posts: SourcePost[], minimumResolvedEvents = 10): HistoryAudit {
  const seen = new Set<string>();
  const duplicatePostIds = new Set<string>();
  const invalidRows: HistoryAudit["invalidRows"] = [];
  const events = new Map<string, SourcePost[]>();

  for (const post of posts) {
    if (seen.has(post.sourcePostId)) duplicatePostIds.add(post.sourcePostId);
    seen.add(post.sourcePostId);

    if (Number.isNaN(Date.parse(post.publishedAt))) {
      invalidRows.push({ sourcePostId: post.sourcePostId, reason: "invalid publishedAt" });
    }
    if (!post.url.startsWith("https://")) {
      invalidRows.push({ sourcePostId: post.sourcePostId, reason: "source URL must use HTTPS" });
    }
    if (classifyResetText(post.text) !== post.humanLabel && post.humanLabel !== "rumored") {
      invalidRows.push({
        sourcePostId: post.sourcePostId,
        reason: `rule label ${classifyResetText(post.text)} differs from human label ${post.humanLabel}`,
      });
    }

    if (post.eventId) {
      const group = events.get(post.eventId) ?? [];
      group.push(post);
      events.set(post.eventId, group);
    }
  }

  const resolvedEventCount = [...events.values()].filter((group) =>
    group.some((post) => post.humanLabel === "confirmed"),
  ).length;

  return {
    postCount: posts.length,
    eventCount: events.size,
    resolvedEventCount,
    irrelevantCount: posts.filter((post) => post.humanLabel === "irrelevant").length,
    duplicatePostIds: [...duplicatePostIds],
    invalidRows,
    accuracyStatus:
      resolvedEventCount >= minimumResolvedEvents ? "eligible" : "insufficient_evidence",
  };
}
