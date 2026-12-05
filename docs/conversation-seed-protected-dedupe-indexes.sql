-- Operator-approved maintenance only. Do not run from automatic draft sync.
-- Run only after verifying current account D1 quota and making an appropriate recovery plan.
-- Creation builds two expression indexes and may read existing table rows. No history should be edited.
-- The new sync explicitly refuses to write until EXPLAIN proves both exact-key indexes are in use.
CREATE INDEX IF NOT EXISTS idx_xjw_seed_protected_trim_title ON social_posts(trim(title))
  WHERE status IN ('published','scheduled','approved','manual_required');
CREATE INDEX IF NOT EXISTS idx_xjw_seed_protected_trim_copy ON social_posts(trim(copy))
  WHERE status IN ('published','scheduled','approved','manual_required');
