CREATE TABLE IF NOT EXISTS xjw_line_support_knowledge_versions (
  category TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  state TEXT NOT NULL CHECK (state IN ('draft', 'approved', 'returned')),
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  actor TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  PRIMARY KEY (category, revision)
);
