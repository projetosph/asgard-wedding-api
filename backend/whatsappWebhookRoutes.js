const express = require("express");
const crypto = require("crypto");
const { pool } = require("./db");
const { responderMensagemRecebida } = require("./services/azgardAi");

const router = express.Router();

function compararSeguramente(a, b) {
  const valorA = Buffer.from(String(a || ""));
  const valorB = Buffer.from(String(b || ""));

  return valorA.length === valorB.length &&
    crypto.timingSafeEqual(valorA, valorB);
}

function extrairConteudo(message) {
  if (message.type === "text") return message.text?.body || "";
  if (message.type === "button") return message.button?.text || "";
  if (message.type === "interactive") {
    return message.interactive?.button_reply?.title ||
      message.interactive?.list_reply?.title || "";
  }
  if (message.type === "image") return message.image?.caption || "[Imagem recebida]";
  if (message.type === "video") return message.video?.caption || "[Vídeo recebido]";
  if (message.type === "audio") return "[Áudio recebido]";
  if (message.type === "document") return message.document?.filename || "[Documento recebido]";
  if (message.type === "location") return "[Localização recebida]";
  if (message.type === "sticker") return "[Figurinha recebida]";
  return "";
}

async function salvarMensagemRecebida(message, contact, phoneNumberId) {
  const waId = String(message.from || "");
  const wamid = String(message.id || "");

  if (!waId || !wamid || !phoneNumberId) return;

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const nomePerfil = contact?.profile?.name || null;
    const contatoResult = await client.query(
      `INSERT INTO whatsapp_contatos (wa_id, nome_perfil)
       VALUES ($1, $2)
       ON CONFLICT (wa_id) DO UPDATE SET
         nome_perfil = COALESCE(EXCLUDED.nome_perfil, whatsapp_contatos.nome_perfil),
         atualizado_em = NOW()
       RETURNING id`,
      [waId, nomePerfil]
    );

    const contatoId = contatoResult.rows[0].id;
    const conversaResult = await client.query(
      `INSERT INTO whatsapp_conversas
         (contato_id, phone_number_id, ultima_mensagem_em)
       VALUES ($1, $2, NOW())
       ON CONFLICT (contato_id, phone_number_id) DO UPDATE SET
         ultima_mensagem_em = NOW(),
         atualizado_em = NOW()
       RETURNING id`,
      [contatoId, String(phoneNumberId)]
    );

    const conversaId = conversaResult.rows[0].id;
    const timestamp = Number(message.timestamp);
    const enviadaEm = Number.isFinite(timestamp) && timestamp > 0
      ? new Date(timestamp * 1000)
      : new Date();

    const mensagemInserida = await client.query(
      `INSERT INTO whatsapp_mensagens
         (conversa_id, wamid, direcao, tipo, conteudo, payload, enviada_em)
       VALUES ($1, $2, 'entrada', $3, $4, $5::jsonb, $6)
       ON CONFLICT (wamid) DO NOTHING`,
      [
        conversaId,
        wamid,
        String(message.type || "unknown"),
        extrairConteudo(message),
        JSON.stringify(message),
        enviadaEm
      ]
    );

    await client.query("COMMIT");
    return { conversaId, waId, wamid, conteudo: extrairConteudo(message), inserida: mensagemInserida.rowCount > 0 };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function atualizarStatus(status) {
  const wamid = String(status.id || "");
  const valor = String(status.status || "");

  if (!wamid || !["sent", "delivered", "read", "failed", "deleted"].includes(valor)) {
    return;
  }

  await pool.query(
    `UPDATE whatsapp_mensagens
     SET status = $2
     WHERE wamid = $1 AND direcao = 'saida'`,
    [wamid, valor]
  );
}

// Verificação inicial do endpoint pela Meta.
router.get("/api/whatsapp/webhook", (req, res) => {
  const modo = req.query["hub.mode"];
  const tokenRecebido = req.query["hub.verify_token"];
  const desafio = req.query["hub.challenge"];
  const tokenConfigurado = process.env.WHATSAPP_VERIFY_TOKEN;

  if (!tokenConfigurado) {
    console.error("WHATSAPP_VERIFY_TOKEN não configurado.");
    return res.sendStatus(500);
  }

  if (
    modo === "subscribe" &&
    compararSeguramente(tokenRecebido, tokenConfigurado) &&
    typeof desafio === "string"
  ) {
    return res.status(200).type("text/plain").send(desafio);
  }

  return res.sendStatus(403);
});

// Recebe, autentica e persiste mensagens e atualizações de status.
router.post("/api/whatsapp/webhook", async (req, res) => {
  const appSecret = process.env.META_APP_SECRET;
  const assinatura = req.get("x-hub-signature-256") || "";
  const corpoBruto = req.rawBody;

  if (!appSecret) {
    console.error("META_APP_SECRET não configurado.");
    return res.sendStatus(503);
  }

  if (!Buffer.isBuffer(corpoBruto)) {
    console.error("Corpo bruto do webhook indisponível.");
    return res.sendStatus(400);
  }

  const assinaturaEsperada =
    "sha256=" +
    crypto.createHmac("sha256", appSecret).update(corpoBruto).digest("hex");

  if (!compararSeguramente(assinatura, assinaturaEsperada)) {
    return res.sendStatus(401);
  }

  const payload = req.body;

  if (
    !payload ||
    payload.object !== "whatsapp_business_account" ||
    !Array.isArray(payload.entry)
  ) {
    return res.sendStatus(400);
  }

  try {
    const respostasPendentes = [];
    for (const entry of payload.entry) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        const phoneNumberId = value.metadata?.phone_number_id;

        for (const message of value.messages || []) {
          const contact = (value.contacts || []).find(
            item => String(item.wa_id || "") === String(message.from || "")
          ) || null;

          const salva = await salvarMensagemRecebida(message, contact, phoneNumberId);
          if (
            salva?.inserida &&
            ["text", "button", "interactive"].includes(String(message.type || "")) &&
            salva.conteudo
          ) {
            respostasPendentes.push(salva);
          }
        }

        for (const status of value.statuses || []) {
          await atualizarStatus(status);
        }
      }
    }

    res.sendStatus(200);
    if (respostasPendentes.length) {
      console.log("[Azgard IA] Mensagens novas encaminhadas para resposta automática:", respostasPendentes.length);
    }
    for (const pendente of respostasPendentes) {
      setImmediate(() => {
        responderMensagemRecebida({
          conversaId: pendente.conversaId,
          destinatario: pendente.waId,
          mensagem: pendente.conteudo
        }).catch(error => {
          console.error("Falha na resposta automática da Azgard:", error.message);
        });
      });
    }
    return;
  } catch (error) {
    // Retornar 500 permite que a Meta tente entregar o evento novamente.
    console.error("Falha ao processar webhook WhatsApp:", error.message);
    return res.sendStatus(500);
  }
});

module.exports = router;
