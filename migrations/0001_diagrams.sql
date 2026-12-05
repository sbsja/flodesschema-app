-- One row per diagram, per person: `name` is the short key the agent and the
-- person use for it ("2-dataflode-oversikt").
CREATE TABLE diagrams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT,
  versions INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (owner, name)
);

-- Every drawing of a diagram is kept: the picture (SVG) and the Python script
-- that built it, so that a later request can change it.
CREATE TABLE versions (
  diagram_id INTEGER NOT NULL,
  n INTEGER NOT NULL,
  svg TEXT NOT NULL,
  source TEXT,
  note TEXT,
  width INTEGER,
  height INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (diagram_id, n)
);

CREATE INDEX diagrams_owner_updated ON diagrams (owner, updated_at DESC);
