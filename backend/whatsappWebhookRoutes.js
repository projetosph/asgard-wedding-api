const express = require("express");
const crypto = require("crypto");

const router = express.Router();

function compararSeguramente(a, b) {
  const valorA = Buffer.from(String(a || ""));
  const valorB = Buffer.from(String(b || ""));

  return valorA.length === valorB.length &&
    crypto.timingSafeEqual(valorA, valorB);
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

// Recebe notificações da WhatsApp Business Platform.
// O conteúdo das mensagens não é registrado em log.
router.post("/api/whatsapp/webhook", (req, res) => {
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
    crypto
      .createHmac("sha256", appSecret)
      .update(corpoBruto)
      .digest("hex");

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

  // Próxima etapa: persistir eventos e encaminhar mensagens à IA.
  // Por enquanto, confirma o recebimento para a Meta sem expor dados pessoais.
  const quantidadeEntradas = payload.entry.length;
  console.info(
    "Webhook WhatsApp autenticado. Entradas recebidas:",
    quantidadeEntradas
  );

  return res.sendStatus(200);
});

module.exports = router;
