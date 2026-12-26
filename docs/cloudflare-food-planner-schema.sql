-- Apply explicitly after backup and free-plan D1 budget verification.
-- This isolated table is not a social publishing queue; no data seeds.
CREATE TABLE IF NOT EXISTS xjw_food_planner_entries (
  id TEXT PRIMARY KEY NOT NULL CHECK(length(id) BETWEEN 1 AND 80),
  title_key TEXT NOT NULL UNIQUE CHECK(length(title_key) BETWEEN 1 AND 500),
  revision INTEGER NOT NULL CHECK(revision BETWEEN 0 AND 2147483646),
  data TEXT NOT NULL CHECK(length(data)<=32768),
  media_reference TEXT CHECK(media_reference IS NULL OR length(media_reference)<=256)
);
