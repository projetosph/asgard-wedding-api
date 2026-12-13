-- Noivaria: estrutura isolada para atendimento via WhatsApp.
-- Execute esta migração manualmente no banco noivaria-db após revisão.

CREATE TABLE IF NOT EXISTS whatsapp_contatos (
  id BIGSERIAL PRIMARY KEY,
  wa_id VARCHAR(32) NOT NULL UNIQUE,
  nome_perfil TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_conversas (
  id BIGSERIAL PRIMARY KEY,
  contato_id BIGINT NOT NULL REFERENCES whatsapp_contatos(id) ON DELETE CASCADE,
  phone_number_id VARCHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'bot'
    CHECK (status IN ('bot', 'humano', 'encerrada')),
  ultima_mensagem_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contato_id, phone_number_id)
);

CREATE TABLE IF NOT EXISTS whatsapp_mensagens (
  id BIGSERIAL PRIMARY KEY,
  conversa_id BIGINT NOT NULL REFERENCES whatsapp_conversas(id) ON DELETE CASCADE,
  wamid VARCHAR(255) NOT NULL UNIQUE,
  direcao VARCHAR(10) NOT NULL CHECK (direcao IN ('entrada', 'saida')),
  tipo VARCHAR(40) NOT NULL,
  conteudo TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(20),
  enviada_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_conversas_status
  ON whatsapp_conversas(status);

CREATE INDEX IF NOT EXISTS idx_whatsapp_mensagens_conversa_data
  ON whatsapp_mensagens(conversa_id, criado_em DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_mensagens_wamid
  ON whatsapp_mensagens(wamid);
