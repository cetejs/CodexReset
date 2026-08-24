import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ResetLabel, SourcePost } from "../domain/reset.ts";
import { SCHEMA_SQL } from "./schema.ts";

export interface StoredPost {
  source_post_id: string;
  source: string;
  author_handle: string;
  published_at: string;
  url: string;
  raw_text: string;
  ingested_at: string;
}

export interface PredictionSnapshot {
  predictionId: string;
  eventId: string;
  createdAt: string;
  earliestAt: string;
  latestAt: string;
  confidence: number;
  algorithmVersion: string;
  status: "active" | "superseded" | "resolved";
  baselineName?: string;
  evidencePostIds: string[];
}

export interface StoredEventSummary {
  event_id: string;
  first_seen_at: string;
  last_seen_at: string;
  confirmed_at: string | null;
  evidence_count: number;
  labels: string;
}

export interface StoredPredictionEvaluation {
  prediction_id: string;
  created_at: string;
  earliest_at: string;
  latest_at: string;
  observed_at: string;
  confidence: number;
}

export interface StoredActivePrediction {
  prediction_id: string;
  event_id: string;
  created_at: string;
  earliest_at: string;
  latest_at: string;
  confidence: number;
  algorithm_version: string;
  evidence_count: number;
}

export interface StoredPersonalObservation {
  observation_id: string;
  event_id: string;
  observed_at: string;
  note: string | null;
  created_at: string;
}

export interface StoredEventEvidence {
  source_post_id: string;
  author_handle: string;
  published_at: string;
  url: string;
  raw_text: string;
  human_label: string;
}

export interface ReviewCandidate {
  sourcePostId: string;
  suggestedLabel: ResetLabel;
  suggestedEventId: string;
  confidence: number;
  reason: string;
  classifiedAt: string;
}

export interface StoredReviewCandidate {
  source_post_id: string;
  author_handle: string;
  published_at: string;
  url: string;
  raw_text: string;
  suggested_label: ResetLabel;
  suggested_event_id: string;
  confidence: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
}

export class ResetDatabase {
  readonly connection: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.connection = new DatabaseSync(path);
    this.connection.exec(SCHEMA_SQL);
  }

  close(): void {
    this.connection.close();
  }

  importPosts(posts: SourcePost[], now = new Date().toISOString()): number {
    const insertPost = this.connection.prepare(`
      INSERT INTO source_posts(
        source, source_post_id, author_handle, published_at, url, raw_text, ingested_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_post_id) DO NOTHING
    `);
    const insertEvent = this.connection.prepare(`
      INSERT INTO reset_events(event_id, scope, review_status, created_at)
      VALUES (?, 'global', 'provisional', ?)
      ON CONFLICT(event_id) DO NOTHING
    `);
    const insertEvidence = this.connection.prepare(`
      INSERT INTO event_evidence(event_id, source_post_id, human_label, label_source, labeled_at)
      VALUES (?, ?, ?, 'human_seed_review', ?)
      ON CONFLICT(event_id, source_post_id) DO NOTHING
    `);

    let inserted = 0;
    this.connection.exec("BEGIN IMMEDIATE");
    try {
      for (const post of posts) {
        const result = insertPost.run(
          post.source,
          post.sourcePostId,
          post.authorHandle,
          post.publishedAt,
          post.url,
          post.text,
          now,
        );
        inserted += Number(result.changes);
        if (post.eventId) {
          insertEvent.run(post.eventId, now);
          insertEvidence.run(post.eventId, post.sourcePostId, post.humanLabel, now);
        }
      }
      this.connection.exec("COMMIT");
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
    return inserted;
  }

  listPosts(): StoredPost[] {
    return this.connection
      .prepare(`SELECT source_post_id, source, author_handle, published_at, url, raw_text, ingested_at
                FROM source_posts ORDER BY published_at DESC`)
      .all() as unknown as StoredPost[];
  }

  latestXPostId(): string | undefined {
    const row = this.connection.prepare(`
      SELECT source_post_id FROM source_posts
      WHERE source = 'x' AND source_post_id GLOB '[0-9]*'
      ORDER BY CAST(source_post_id AS INTEGER) DESC LIMIT 1
    `).get() as { source_post_id: string } | undefined;
    return row?.source_post_id;
  }

  countEvents(): number {
    const row = this.connection.prepare("SELECT COUNT(*) AS count FROM reset_events").get() as {
      count: number;
    };
    return Number(row.count);
  }

  listEventSummaries(): StoredEventSummary[] {
    return this.connection.prepare(`
      SELECT
        e.event_id,
        MIN(p.published_at) AS first_seen_at,
        MAX(p.published_at) AS last_seen_at,
        MIN(CASE WHEN ee.human_label = 'confirmed' THEN p.published_at END) AS confirmed_at,
        COUNT(*) AS evidence_count,
        GROUP_CONCAT(ee.human_label, ',') AS labels
      FROM reset_events e
      JOIN event_evidence ee ON ee.event_id = e.event_id
      JOIN source_posts p ON p.source_post_id = ee.source_post_id
      WHERE e.scope = 'global'
      GROUP BY e.event_id
      ORDER BY last_seen_at DESC
    `).all() as unknown as StoredEventSummary[];
  }

  evidenceForEvent(eventId: string): StoredEventEvidence[] {
    return this.connection.prepare(`
      SELECT
        p.source_post_id,
        p.author_handle,
        p.published_at,
        p.url,
        p.raw_text,
        ee.human_label
      FROM event_evidence ee
      JOIN source_posts p ON p.source_post_id = ee.source_post_id
      WHERE ee.event_id = ?
      ORDER BY p.published_at ASC
    `).all(eventId) as unknown as StoredEventEvidence[];
  }

  enqueueReviews(candidates: ReviewCandidate[]): number {
    const insert = this.connection.prepare(`
      INSERT INTO post_review_queue(
        source_post_id, suggested_label, suggested_event_id,
        confidence, reason, classified_at
      ) SELECT ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM event_evidence WHERE source_post_id = ?
      )
      ON CONFLICT(source_post_id) DO NOTHING
    `);
    let inserted = 0;
    this.connection.exec("BEGIN IMMEDIATE");
    try {
      for (const candidate of candidates) {
        const result = insert.run(
          candidate.sourcePostId,
          candidate.suggestedLabel,
          candidate.suggestedEventId,
          candidate.confidence,
          candidate.reason,
          candidate.classifiedAt,
          candidate.sourcePostId,
        );
        inserted += Number(result.changes);
      }
      this.connection.exec("COMMIT");
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
    return inserted;
  }

  listPendingReviews(): StoredReviewCandidate[] {
    return this.connection.prepare(`
      SELECT
        q.source_post_id, p.author_handle, p.published_at, p.url, p.raw_text,
        q.suggested_label, q.suggested_event_id, q.confidence, q.reason, q.status
      FROM post_review_queue q
      JOIN source_posts p ON p.source_post_id = q.source_post_id
      WHERE q.status = 'pending'
      ORDER BY p.published_at DESC
    `).all() as unknown as StoredReviewCandidate[];
  }

  pendingReviewCount(): number {
    const row = this.connection.prepare(`
      SELECT COUNT(*) AS count FROM post_review_queue WHERE status = 'pending'
    `).get() as { count: number };
    return Number(row.count);
  }

  reviewPost(input: {
    sourcePostId: string;
    decision: "approved" | "rejected";
    label?: ResetLabel;
    eventId?: string;
    now?: string;
  }): { eventId: string; label: ResetLabel } {
    const row = this.connection.prepare(`
      SELECT suggested_label, suggested_event_id FROM post_review_queue
      WHERE source_post_id = ? AND status = 'pending'
    `).get(input.sourcePostId) as { suggested_label: ResetLabel; suggested_event_id: string } | undefined;
    if (!row) throw new Error("pending review was not found");
    const now = input.now ?? new Date().toISOString();
    const eventId = input.eventId ?? row.suggested_event_id;
    const label = input.label ?? row.suggested_label;
    this.connection.exec("BEGIN IMMEDIATE");
    try {
      this.connection.prepare(`
        UPDATE post_review_queue SET status = ?, reviewed_at = ? WHERE source_post_id = ?
      `).run(input.decision, now, input.sourcePostId);
      if (input.decision === "approved") {
        this.connection.prepare(`
          INSERT INTO reset_events(event_id, scope, review_status, created_at)
          VALUES (?, 'global', 'reviewed', ?)
          ON CONFLICT(event_id) DO NOTHING
        `).run(eventId, now);
        this.connection.prepare(`
          INSERT INTO event_evidence(event_id, source_post_id, human_label, label_source, labeled_at)
          VALUES (?, ?, ?, 'dashboard_review', ?)
          ON CONFLICT(event_id, source_post_id) DO NOTHING
        `).run(eventId, input.sourcePostId, label, now);
      }
      this.connection.prepare(`
        INSERT INTO audit_log(occurred_at, action, entity_type, entity_id, details_json)
        VALUES (?, 'review', 'source_post', ?, ?)
      `).run(now, input.sourcePostId, JSON.stringify({ decision: input.decision }));
      this.connection.exec("COMMIT");
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
    return { eventId, label };
  }

  postById(sourcePostId: string): StoredPost | null {
    return (this.connection.prepare(`
      SELECT source_post_id, source, author_handle, published_at, url, raw_text, ingested_at
      FROM source_posts WHERE source_post_id = ?
    `).get(sourcePostId) as unknown as StoredPost | undefined) ?? null;
  }

  activePrediction(): StoredActivePrediction | null {
    return (this.connection.prepare(`
      SELECT
        p.prediction_id, p.event_id, p.created_at, p.earliest_at, p.latest_at,
        p.confidence, p.algorithm_version,
        (SELECT COUNT(*) FROM prediction_evidence pe WHERE pe.prediction_id = p.prediction_id)
          AS evidence_count
      FROM predictions p
      WHERE p.status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM prediction_state_transitions t WHERE t.prediction_id = p.prediction_id
        )
      ORDER BY p.created_at DESC
      LIMIT 1
    `).get() as unknown as StoredActivePrediction | undefined) ?? null;
  }

  transitionActivePredictions(input: {
    status: "superseded" | "resolved";
    occurredAt: string;
    reason: string;
    eventId?: string;
  }): number {
    const rows = this.connection.prepare(`
      SELECT p.prediction_id
      FROM predictions p
      WHERE p.status = 'active'
        AND (? IS NULL OR p.event_id = ?)
        AND NOT EXISTS (
          SELECT 1 FROM prediction_state_transitions t WHERE t.prediction_id = p.prediction_id
        )
    `).all(input.eventId ?? null, input.eventId ?? null) as Array<{ prediction_id: string }>;
    const insert = this.connection.prepare(`
      INSERT INTO prediction_state_transitions(
        transition_id, prediction_id, occurred_at, status, reason
      ) VALUES (?, ?, ?, ?, ?)
    `);
    this.connection.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) {
        insert.run(randomUUID(), row.prediction_id, input.occurredAt, input.status, input.reason);
      }
      this.connection.exec("COMMIT");
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
    return rows.length;
  }

  listPredictionEvaluations(): StoredPredictionEvaluation[] {
    return this.connection.prepare(`
      SELECT
        p.prediction_id,
        p.created_at,
        p.earliest_at,
        p.latest_at,
        p.confidence,
        MIN(o.observed_at) AS observed_at
      FROM predictions p
      JOIN observations o ON o.event_id = p.event_id
      GROUP BY p.prediction_id
      ORDER BY p.created_at DESC
    `).all() as unknown as StoredPredictionEvaluation[];
  }

  addObservation(input: {
    observationId: string;
    eventId: string;
    observedAt: string;
    note?: string;
    now?: string;
  }): void {
    const now = input.now ?? new Date().toISOString();
    this.connection.exec("BEGIN IMMEDIATE");
    try {
      this.connection.prepare(`
        INSERT INTO reset_events(event_id, scope, review_status, created_at)
        VALUES (?, 'personal', 'reviewed', ?)
        ON CONFLICT(event_id) DO NOTHING
      `).run(input.eventId, now);
      this.connection.prepare(`
        INSERT INTO observations(
          observation_id, event_id, scope, observed_at, source_kind, note, created_at
        ) VALUES (?, ?, 'personal', ?, 'user_confirmation', ?, ?)
      `).run(input.observationId, input.eventId, input.observedAt, input.note ?? null, now);
      this.connection.prepare(`
        INSERT INTO audit_log(occurred_at, action, entity_type, entity_id, details_json)
        VALUES (?, 'create', 'observation', ?, ?)
      `).run(now, input.observationId, JSON.stringify({ eventId: input.eventId }));
      this.connection.exec("COMMIT");
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
  }

  listPersonalObservations(): StoredPersonalObservation[] {
    return this.connection.prepare(`
      SELECT observation_id, event_id, observed_at, note, created_at
      FROM observations
      WHERE scope = 'personal' AND source_kind = 'user_confirmation'
      ORDER BY observed_at DESC
    `).all() as unknown as StoredPersonalObservation[];
  }

  createPrediction(snapshot: PredictionSnapshot): void {
    if (Date.parse(snapshot.earliestAt) > Date.parse(snapshot.latestAt)) {
      throw new Error("prediction earliestAt must not be after latestAt");
    }
    const insertPrediction = this.connection.prepare(`
      INSERT INTO predictions(
        prediction_id, event_id, created_at, earliest_at, latest_at,
        confidence, algorithm_version, status, baseline_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertEvidence = this.connection.prepare(`
      INSERT INTO prediction_evidence(prediction_id, source_post_id) VALUES (?, ?)
    `);

    this.connection.exec("BEGIN IMMEDIATE");
    try {
      insertPrediction.run(
        snapshot.predictionId,
        snapshot.eventId,
        snapshot.createdAt,
        snapshot.earliestAt,
        snapshot.latestAt,
        snapshot.confidence,
        snapshot.algorithmVersion,
        snapshot.status,
        snapshot.baselineName ?? null,
      );
      for (const postId of snapshot.evidencePostIds) {
        insertEvidence.run(snapshot.predictionId, postId);
      }
      this.connection.exec("COMMIT");
    } catch (error) {
      this.connection.exec("ROLLBACK");
      throw error;
    }
  }

  hasPrediction(predictionId: string): boolean {
    return Boolean(
      this.connection.prepare("SELECT 1 FROM predictions WHERE prediction_id = ?").get(predictionId),
    );
  }

  addConfirmedObservation(input: {
    observationId: string;
    eventId: string;
    observedAt: string;
    now?: string;
  }): void {
    this.connection.prepare(`
      INSERT INTO observations(
        observation_id, event_id, scope, observed_at, source_kind, created_at
      ) VALUES (?, ?, 'global', ?, 'tibo_confirmation', ?)
      ON CONFLICT(observation_id) DO NOTHING
    `).run(
      input.observationId,
      input.eventId,
      input.observedAt,
      input.now ?? new Date().toISOString(),
    );
  }

  updatePredictionForTest(predictionId: string, confidence: number): void {
    this.connection
      .prepare("UPDATE predictions SET confidence = ? WHERE prediction_id = ?")
      .run(confidence, predictionId);
  }

  labelsForEvent(eventId: string): ResetLabel[] {
    return this.connection
      .prepare("SELECT human_label FROM event_evidence WHERE event_id = ? ORDER BY labeled_at")
      .all(eventId)
      .map((row) => (row as { human_label: ResetLabel }).human_label);
  }
}
