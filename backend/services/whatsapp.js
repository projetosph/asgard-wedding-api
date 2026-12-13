const { pool } = require("../db");

async function enviarTextoWhatsApp({ destinatario, texto }) {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const apiVersion = process.env.WHATSAPP_GRAPH_API_VERSION || "v25.0";

  if (!token || !phoneNumberId) {
    const error = new Error("WHATSAPP_ACCESS_TOKEN ou WHATSAPP_PHONE_NUMBER_ID não configurado.");
    error.status = 503;
    throw error;
  }

  if (!/^v\\d+\\.\\d+$/.test(apiVersion)) {
    const error = new Error("WHATSAPP_GRAPH_API_VERSION inválida.");
    error.status = 500;
    throw error;
  }

  const numero = String(destinatario || "").replace(/\\D/g, "");
  const mensagem = String(texto || "").trim();

  if (!/^\\d{8,15}$/.test(numero)) {
    const error = new Error("Destinatário inválido. Informe o número com DDI, somente dígitos.");
    error.status = 400;
    throw error;
  }

  if (!mensagem || mensagem.length > 4096) {
    const error = new Error("A mensagem deve ter entre 1 e 4096 caracteres.");
    error.status = 400;
    throw error;
  }

  const response = await fetch(
    `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: numero,
        type: "text",
        text: { preview_url: false, body: mensagem }
      }),
      signal: AbortSignal.timeout(15000)
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const error = new Error(
      data?.error?.message || "A Meta recusou o envio da mensagem."
    );
    error.status = 502;
    error.metaCode = data?.error?.code || null;
    error.metaSubcode = data?.error?.error_subcode || null;
    error.metaType = data?.error?.type || null;
    throw error;
  }

  const wamid = data?.messages?.[0]?.id;
  if (!wamid) {
    const error = new Error("A Meta não retornou o identificador da mensagem.");
    error.status = 502;
    throw error;
  }

  // Persistência posterior ao envio evita repetir uma mensagem já aceita pela Meta.
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const contato = await client.query(
        `INSERT INTO whatsapp_contatos (wa_id)
         VALUES ($1)
         ON CONFLICT (wa_id) DO UPDATE SET atualizado_em = NOW()
         RETURNING id`,
        [numero]
      );
      const conversa = await client.query(
        `INSERT INTO whatsapp_conversas (contato_id, phone_number_id, ultima_mensagem_em)
         VALUES ($1, $2, NOW())
         ON CONFLICT (contato_id, phone_number_id) DO UPDATE SET
           ultima_mensagem_em = NOW(), atualizado_em = NOW()
         RETURNING id`,
        [contato.rows[0].id, String(phoneNumberId)]
      );
      await client.query(
        `INSERT INTO whatsapp_mensagens
           (conversa_id, wamid, direcao, tipo, conteudo, payload, status, enviada_em)
         VALUES ($1, $2, 'saida', 'text', $3, $4::jsonb, 'sent', NOW())
         ON CONFLICT (wamid) DO NOTHING`,
        [conversa.rows[0].id, wamid, mensagem, JSON.stringify(data)]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("WhatsApp enviado, mas não foi possível registrar no banco:", error.message);
  }

  return { wamid, destinatario: numero };
}

module.exports = { enviarTextoWhatsApp };
