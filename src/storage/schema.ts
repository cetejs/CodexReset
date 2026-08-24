export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

INSERT INTO schema_meta(key, value)
VALUES ('schema_version', '1')
ON CONFLICT(key) DO NOTHING;

CREATE TABLE IF NOT EXISTS source_posts (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('x', 'manual')),
  source_post_id TEXT NOT NULL UNIQUE,
  author_handle TEXT NOT NULL,
  published_at TEXT NOT NULL,
  url TEXT NOT NULL,
  raw_text TEXT NOT NULL,
  ingested_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS reset_events (
  event_id TEXT PRIMARY KEY,
  scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global', 'personal')),
  review_status TEXT NOT NULL DEFAULT 'provisional'
    CHECK (review_status IN ('provisional', 'reviewed', 'rejected')),
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS event_evidence (
  event_id TEXT NOT NULL REFERENCES reset_events(event_id),
  source_post_id TEXT NOT NULL REFERENCES source_posts(source_post_id),
  human_label TEXT NOT NULL,
  label_source TEXT NOT NULL,
  labeled_at TEXT NOT NULL,
  PRIMARY KEY (event_id, source_post_id)
) STRICT;

CREATE TABLE IF NOT EXISTS observations (
  observation_id TEXT PRIMARY KEY,
  event_id TEXT REFERENCES reset_events(event_id),
  scope TEXT NOT NULL CHECK (scope IN ('global', 'personal')),
  observed_at TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('tibo_confirmation', 'user_confirmation', 'manual_review')),
  note TEXT,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS predictions (
  prediction_id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES reset_events(event_id),
  created_at TEXT NOT NULL,
  earliest_at TEXT NOT NULL,
  latest_at TEXT NOT NULL,
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  algorithm_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'superseded', 'resolved')),
  baseline_name TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS prediction_evidence (
  prediction_id TEXT NOT NULL REFERENCES predictions(prediction_id),
  source_post_id TEXT NOT NULL REFERENCES source_posts(source_post_id),
  PRIMARY KEY (prediction_id, source_post_id)
) STRICT;

CREATE TABLE IF NOT EXISTS prediction_state_transitions (
  transition_id TEXT PRIMARY KEY,
  prediction_id TEXT NOT NULL REFERENCES predictions(prediction_id),
  occurred_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('superseded', 'resolved')),
  reason TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS post_review_queue (
  source_post_id TEXT PRIMARY KEY REFERENCES source_posts(source_post_id),
  suggested_label TEXT NOT NULL,
  suggested_event_id TEXT NOT NULL,
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  classified_at TEXT NOT NULL,
  reviewed_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS audit_log (
  audit_id INTEGER PRIMARY KEY,
  occurred_at TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details_json TEXT NOT NULL
) STRICT;

CREATE TRIGGER IF NOT EXISTS predictions_no_update
BEFORE UPDATE ON predictions
BEGIN
  SELECT RAISE(ABORT, 'prediction snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS predictions_no_delete
BEFORE DELETE ON predictions
BEGIN
  SELECT RAISE(ABORT, 'prediction snapshots are immutable');
END;

CREATE TRIGGER IF NOT EXISTS prediction_evidence_no_update
BEFORE UPDATE ON prediction_evidence
BEGIN
  SELECT RAISE(ABORT, 'prediction evidence is immutable');
END;

CREATE TRIGGER IF NOT EXISTS prediction_evidence_no_delete
BEFORE DELETE ON prediction_evidence
BEGIN
  SELECT RAISE(ABORT, 'prediction evidence is immutable');
END;

CREATE TRIGGER IF NOT EXISTS prediction_transitions_no_update
BEFORE UPDATE ON prediction_state_transitions
BEGIN
  SELECT RAISE(ABORT, 'prediction transitions are immutable');
END;

CREATE TRIGGER IF NOT EXISTS prediction_transitions_no_delete
BEFORE DELETE ON prediction_state_transitions
BEGIN
  SELECT RAISE(ABORT, 'prediction transitions are immutable');
END;
`;
