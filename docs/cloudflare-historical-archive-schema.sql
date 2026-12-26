-- Dedicated, append-only historical archive. Apply deliberately to existing ERP D1
-- only after preview/schema checks and owner-authorized migration; not at startup.
CREATE TABLE IF NOT EXISTS xjw_historical_archive (
  scope TEXT NOT NULL CHECK (scope IN ('risk_history','pending_review_history','operations_baseline','content_hub_unverified_baseline')),
  source_id TEXT NOT NULL,
  source_native_id TEXT NOT NULL,
  title TEXT NOT NULL,
  historical_status TEXT NOT NULL,
  snapshot_at TEXT NOT NULL,
  record_sha256 TEXT NOT NULL CHECK (length(record_sha256)=64),
  envelope_sha256 TEXT NOT NULL CHECK (length(envelope_sha256)=64),
  envelope_json TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  PRIMARY KEY (scope, source_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS xjw_historical_archive_window
  ON xjw_historical_archive (scope, snapshot_at DESC, source_id DESC);
