CREATE TABLE IF NOT EXISTS sync_files (
  store TEXT NOT NULL,
  module TEXT NOT NULL,
  path TEXT NOT NULL,
  version TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size >= 0),
  content_type TEXT NOT NULL,
  modified_at TEXT NOT NULL,
  chunk_count INTEGER NOT NULL CHECK (chunk_count >= 0),
  PRIMARY KEY (store, module, path)
) WITHOUT ROWID, STRICT;

CREATE TABLE IF NOT EXISTS sync_file_chunks (
  store TEXT NOT NULL,
  module TEXT NOT NULL,
  path TEXT NOT NULL,
  chunk_number INTEGER NOT NULL CHECK (chunk_number >= 0),
  body BLOB NOT NULL,
  PRIMARY KEY (store, module, path, chunk_number),
  FOREIGN KEY (store, module, path)
    REFERENCES sync_files (store, module, path)
    ON DELETE CASCADE
) WITHOUT ROWID, STRICT;
