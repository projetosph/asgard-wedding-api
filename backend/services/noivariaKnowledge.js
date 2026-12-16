const { pool } = require("../db");

const REPO = process.env.NOIVARIA_KNOWLEDGE_REPO || "projetosph/asgard-wedding-api";
const BRANCH = process.env.NOIVARIA_KNOWLEDGE_BRANCH || "main";
const MAX_FILES = 140;
const CHUNK_SIZE = 2200;

let tabelaPronta = false;

async function garantirTabela() {
  if (tabelaPronta) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS azgard_knowledge (
      id BIGSERIAL PRIMARY KEY,
      source_path TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      source_sha TEXT,
      indexed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (source_path, chunk_index)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_azgard_knowledge_path ON azgard_knowledge(source_path)`);
  tabelaPronta = true;
}

function arquivoElegivel(path) {
  if (!/^(frontend|backend)\//.test(path)) return false;
  if (/\/(assets|node_modules|dist|build)\//i.test(path)) return false;
  if (/\.(png|jpe?g|webp|gif|svg|ico|woff2?|ttf|mp4|pdf|zip)$/i.test(path)) return false;
  if (/\.(html|js|css|md|sql|json)$/i.test(path)) return true;
  return false;
}

function dividirEmBlocos(texto, tamanho = CHUNK_SIZE) {
  const linhas = String(texto || "").split("\n");
  const blocos = [];
  let atual = "";
  for (const linha of linhas) {
    if (atual.length + linha.length + 1 > tamanho && atual) {
      blocos.push(atual);
      atual = "";
    }
    atual += (atual ? "\n" : "") + linha;
  }
  if (atual.trim()) blocos.push(atual);
  return blocos;
}

async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Azgard-Noivaria-Knowledge" },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error(`GitHub respondeu HTTP ${response.status} ao consultar a base Noivaria.`);
  return response.json();
}

async function fetchTexto(url) {
  const response = await fetch(url, {
    headers: { "User-Agent": "Azgard-Noivaria-Knowledge" },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error(`Não foi possível ler ${url} (HTTP ${response.status}).`);
  return response.text();
}

async function comConcorrencia(itens, limite, tarefa) {
  const resultados = [];
  let indice = 0;
  const workers = Array.from({ length: Math.min(limite, itens.length) }, async () => {
    while (indice < itens.length) {
      const atual = indice++;
      resultados[atual] = await tarefa(itens[atual]);
    }
  });
  await Promise.all(workers);
  return resultados;
}

async function sincronizarConhecimentoNoivaria() {
  await garantirTabela();
  const api = `https://api.github.com/repos/${REPO}/git/trees/${BRANCH}?recursive=1`;
  const arvore = await fetchJson(api);
  if (arvore.truncated) throw new Error("A árvore do repositório Noivaria veio incompleta; sincronização cancelada.");

  const arquivos = (arvore.tree || [])
    .filter(item => item.type === "blob" && arquivoElegivel(item.path))
    .slice(0, MAX_FILES);

  const baseRaw = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/`;
  const documentos = await comConcorrencia(arquivos, 5, async item => {
    try {
      const conteudo = await fetchTexto(baseRaw + item.path);
      return { path: item.path, sha: item.sha, conteudo };
    } catch (erro) {
      console.warn("[Az! Knowledge] Arquivo ignorado:", item.path, erro.message);
      return null;
    }
  });

  const validos = documentos.filter(Boolean);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const caminhos = [];
    let totalBlocos = 0;
    for (const doc of validos) {
      caminhos.push(doc.path);
      const blocos = dividirEmBlocos(doc.conteudo);
      for (let i = 0; i < blocos.length; i++) {
        await client.query(
          `INSERT INTO azgard_knowledge (source_path, chunk_index, title, content, source_sha, indexed_at)
           VALUES ($1,$2,$3,$4,$5,NOW())
           ON CONFLICT (source_path, chunk_index) DO UPDATE SET
             title = EXCLUDED.title,
             content = EXCLUDED.content,
             source_sha = EXCLUDED.source_sha,
             indexed_at = NOW()`,
          [doc.path, i, doc.path.split("/").pop(), blocos[i], doc.sha]
        );
        totalBlocos++;
      }
      await client.query(
        "DELETE FROM azgard_knowledge WHERE source_path = $1 AND chunk_index >= $2",
        [doc.path, blocos.length]
      );
    }
    // Só remove documentos obsoletos quando todos os arquivos elegíveis foram lidos.
    // Uma falha temporária no GitHub não pode apagar conteúdo válido já indexado.
    if (caminhos.length && validos.length === arquivos.length) {
      await client.query("DELETE FROM azgard_knowledge WHERE NOT (source_path = ANY($1::text[]))", [caminhos]);
    } else if (validos.length !== arquivos.length) {
      console.warn(`[Az! Knowledge] Sincronização parcial: ${arquivos.length - validos.length} arquivos não foram lidos; documentos anteriores foram preservados.`);
    }
    await client.query("COMMIT");
    console.log(`[Az! Knowledge] ${validos.length} arquivos e ${totalBlocos} blocos da Noivaria sincronizados (${REPO}@${BRANCH}).`);
    return { arquivos: validos.length, blocos: totalBlocos, branch: BRANCH };
  } catch (erro) {
    await client.query("ROLLBACK");
    throw erro;
  } finally {
    client.release();
  }
}

async function buscarConhecimentoNoivaria(pergunta) {
  await garantirTabela();
  const texto = String(pergunta || "").trim().slice(0, 1000);
  if (!texto) return "";

  const tokens = [...new Set((texto.toLowerCase().match(/[a-z0-9áéíóúãõç]{3,}/g) || []).slice(0, 12))];
  if (!tokens.length) return "";

  const consulta = tokens.map(token => token.replace(/[^a-z0-9áéíóúãõç]/g, "") + ":*").join(" | ");
  const { rows } = await pool.query(
    `SELECT source_path, title, content,
            ts_rank(to_tsvector('simple', coalesce(title,'') || ' ' || content),
                    to_tsquery('simple', $1)) AS relevancia
     FROM azgard_knowledge
     WHERE to_tsvector('simple', coalesce(title,'') || ' ' || content) @@ to_tsquery('simple', $1)
     ORDER BY relevancia DESC, indexed_at DESC
     LIMIT 6`,
    [consulta]
  );

  if (!rows.length) return "";
  return rows.map((row, i) =>
    `[Referência ${i + 1} | ${row.source_path}]\n${row.content}`
  ).join("\n\n").slice(0, 10500);
}

module.exports = { sincronizarConhecimentoNoivaria, buscarConhecimentoNoivaria };
