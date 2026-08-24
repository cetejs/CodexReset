import { randomUUID } from "node:crypto";
import { classifyResetText, type SourcePost } from "../domain/reset.ts";

export interface RulePrediction {
  predictionId: string;
  eventId: string;
  createdAt: string;
  earliestAt: string;
  latestAt: string;
  confidence: number;
  algorithmVersion: "rules-v1";
  evidencePostIds: string[];
  reason: string;
  requiresHumanReview: boolean;
}

interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
}

function pacificParts(date: Date): LocalDateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const values = Object.fromEntries(
    formatter.formatToParts(date).map((part) => [part.type, part.value]),
  );
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
  };
}

function utcFromPacificFixedOffset(
  parts: Pick<LocalDateParts, "year" | "month" | "day">,
  hour: number,
  minute: number,
  offsetHours: 7 | 8,
): Date {
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day, hour + offsetHours, minute));
}

function addLocalDays(parts: LocalDateParts, days: number): LocalDateParts {
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: parts.hour,
  };
}

function prediction(
  post: SourcePost,
  eventId: string,
  earliest: Date,
  latest: Date,
  confidence: number,
  reason: string,
  requiresHumanReview = false,
): RulePrediction {
  return {
    predictionId: randomUUID(),
    eventId,
    createdAt: post.publishedAt,
    earliestAt: earliest.toISOString(),
    latestAt: latest.toISOString(),
    confidence,
    algorithmVersion: "rules-v1",
    evidencePostIds: [post.sourcePostId],
    reason,
    requiresHumanReview,
  };
}

export function predictFromPost(post: SourcePost, eventId: string): RulePrediction | null {
  const createdAt = new Date(post.publishedAt);
  if (Number.isNaN(createdAt.getTime())) throw new Error("post publishedAt is invalid");
  const text = post.text.toLowerCase();
  const label = classifyResetText(post.text);
  if (["confirmed", "cancelled", "issue", "irrelevant"].includes(label)) return null;

  const malformedClock = text.match(/(?:around|by|at)\s+(\d{1,2})pm\s+(?:pst|pdt)/);
  if (malformedClock && Number(malformedClock[1]) > 12) {
    const end = new Date(createdAt.getTime() + 24 * 60 * 60 * 1_000);
    return prediction(
      post,
      eventId,
      createdAt,
      end,
      0.25,
      "Malformed 12-hour clock expression requires human review.",
      true,
    );
  }

  const deadline = text.match(/\bby\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(pst|pdt)\b/);
  if (deadline) {
    let hour = Number(deadline[1]);
    const minute = Number(deadline[2] ?? 0);
    if (deadline[3] === "pm" && hour < 12) hour += 12;
    if (deadline[3] === "am" && hour === 12) hour = 0;
    if (hour > 23 || minute > 59) {
      return prediction(
        post,
        eventId,
        createdAt,
        new Date(createdAt.getTime() + 24 * 60 * 60 * 1_000),
        0.2,
        "Invalid clock expression requires human review.",
        true,
      );
    }
    let local = pacificParts(createdAt);
    if (hour < local.hour) local = addLocalDays(local, 1);
    const fixedOffset = deadline[4] === "pdt" ? 7 : 8;
    const latest = utcFromPacificFixedOffset(local, hour, minute, fixedOffset);
    return prediction(
      post,
      eventId,
      createdAt,
      latest,
      0.9,
      `Explicit deadline preserved as ${deadline[0]}.`,
    );
  }

  if (/next hour(?: or so)?/.test(text)) {
    return prediction(
      post,
      eventId,
      new Date(createdAt.getTime() + 30 * 60 * 1_000),
      new Date(createdAt.getTime() + 90 * 60 * 1_000),
      0.75,
      "Source says the reset is landing in the next hour or so.",
    );
  }

  if (/tomorrow/.test(text)) {
    const nextDay = addLocalDays(pacificParts(createdAt), 1);
    return prediction(
      post,
      eventId,
      utcFromPacificFixedOffset(nextDay, 0, 0, 7),
      utcFromPacificFixedOffset(nextDay, 23, 59, 8),
      0.4,
      "Source promises a reset tomorrow without a precise time.",
    );
  }

  if (/during the day/.test(text)) {
    const tomorrow = addLocalDays(pacificParts(createdAt), 1);
    return prediction(
      post,
      eventId,
      createdAt,
      utcFromPacificFixedOffset(tomorrow, 0, 0, 8),
      0.55,
      "Source promises a reset during the current Pacific day.",
    );
  }

  return null;
}

