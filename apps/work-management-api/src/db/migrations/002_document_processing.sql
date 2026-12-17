CREATE TABLE documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filename VARCHAR(255) NOT NULL,
  content_type VARCHAR(100) NOT NULL CHECK (content_type = 'text/plain'),
  byte_size BIGINT NOT NULL CHECK (byte_size > 0),
  sha256 CHAR(64) NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  status VARCHAR(20) NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'processing', 'processed', 'failed')),
  processing_generation INTEGER NOT NULL DEFAULT 1 CHECK (processing_generation > 0),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  word_count INTEGER,
  character_count INTEGER,
  preview TEXT,
  searchable_text TEXT,
  search_vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', coalesce(searchable_text, ''))) STORED,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ,
  CONSTRAINT documents_filename_not_blank CHECK (btrim(filename) <> ''),
  CONSTRAINT documents_sha256_format CHECK (sha256 ~ '^[0-9a-f]{64}$')
);

CREATE INDEX documents_created_at_idx ON documents (created_at DESC);
CREATE INDEX documents_search_vector_idx ON documents USING GIN (search_vector);

CREATE TABLE document_processing_attempts (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  document_id UUID NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  generation INTEGER NOT NULL DEFAULT 1 CHECK (generation > 0),
  attempt_number INTEGER NOT NULL CHECK (attempt_number > 0),
  status VARCHAR(20) NOT NULL CHECK (status IN ('processing', 'succeeded', 'retrying', 'failed')),
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  UNIQUE (document_id, generation, attempt_number)
);

CREATE INDEX document_processing_attempts_document_idx
  ON document_processing_attempts (document_id, generation, attempt_number DESC);

CREATE TABLE outbox_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type VARCHAR(100) NOT NULL,
  aggregate_type VARCHAR(80) NOT NULL,
  aggregate_id UUID NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ,
  publish_attempts INTEGER NOT NULL DEFAULT 0 CHECK (publish_attempts >= 0),
  last_error TEXT
);

CREATE INDEX outbox_events_pending_idx
  ON outbox_events (created_at, id)
  WHERE published_at IS NULL;
