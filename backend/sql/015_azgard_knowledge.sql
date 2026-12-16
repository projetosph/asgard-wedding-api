-- Base de conhecimento consultável do Az! sobre a aplicação Noivaria.
-- A tabela também é criada automaticamente pelo serviço na inicialização.
CREATE TABLE IF NOT EXISTS azgard_knowledge (
  id BIGSERIAL PRIMARY KEY,
  source_path TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  source_sha TEXT,
  indexed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_path, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_azgard_knowledge_path
  ON azgard_knowledge(source_path);
