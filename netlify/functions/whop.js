// Whop webhook -> Discord. Posts every Whop payment (and failures, refunds, disputes) to a Discord channel.
// Setup: Whop dashboard > Developer > Webhooks > Create: URL /.netlify/functions/whop, events payment.succeeded,
// payment.failed, refund.created, dispute.created. Put the signing secret in Netlify env WHOP_WEBHOOK_SECRET,
// and the Discord channel webhook in DISCORD_WEBHOOKS under {"whop":{"PAYMENTS":"https://discord.com/api/webhooks/..."}}.
const crypto = require("crypto");
const { hook, discord } = require("./lib");

// Standard Webhooks signature check (Whop uses this spec): HMAC-SHA256 of "id.timestamp.body", base64.
function verify(headers, body) {
  const secret = process.env.WHOP_WEBHOOK_SECRET;
  if (!secret) return { ok: false, reason: "WHOP_WEBHOOK_SECRET not set" };
  const h = {}; Object.keys(headers || {}).forEach((k) => { h[k.toLowerCase()] = headers[k]; });
  const id = h["webhook-id"], ts = h["webhook-timestamp"], sig = h["webhook-signature"] || "";
  if (!id || !ts || !sig) return { ok: false, reason: "missing signature headers" };
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 600) return { ok: false, reason: "stale timestamp" };
  const raw = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  let key; try { key = Buffer.from(raw, "base64"); } catch (e) { key = Buffer.from(raw); }
  const tryKeys = [key, Buffer.from(secret)];
  const expected = tryKeys.map((k) => crypto.createHmac("sha256", k).update(`${id}.${ts}.${body}`).digest("base64"));
  const given = sig.split(" ").map((s) => s.split(",")[1]).filter(Boolean);
  return { ok: given.some((g) => expected.includes(g)), reason: "signature mismatch" };
}

const pick = (o, paths) => { for (const p of paths) { const v = p.split(".").reduce((a, k) => (a == null ? a : a[k]), o); if (v !== undefined && v !== null && v !== "") return v; } return ""; };
const money = (v, cur) => { const n = Number(v); if (!isFinite(n)) return String(v || "-"); return (cur && cur.toUpperCase() !== "USD" ? cur.toUpperCase() + " " : "$") + n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 }); };

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "POST only" };
  const body = event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : (event.body || "");
  const v = verify(event.headers, body);
  if (!v.ok) return { statusCode: 401, body: v.reason };
  let p = {}; try { p = JSON.parse(body); } catch (e) { return { statusCode: 400, body: "bad json" }; }
  const type = p.type || p.action || "";
  const d = p.data || {};
  const cur = pick(d, ["currency", "settlement_currency"]);
  const amount = pick(d, ["total", "final_amount", "usd_total", "amount", "subtotal"]);
  const who = pick(d, ["user.name", "member.name", "user.username", "member.user.name"]) || "-";
  const email = pick(d, ["user.email", "member.email", "member.user.email", "email"]) || "-";
  const product = pick(d, ["product.title", "access_pass.title", "plan.title", "product.name", "plan.id"]) || "-";
  const head = {
    "payment.succeeded": "**Payment received (Whop)**",
    "payment.failed": "**Payment FAILED (Whop) - chase today**",
    "refund.created": "**Refund issued (Whop)**",
    "dispute.created": "**DISPUTE opened (Whop) - act now**",
  }[type] || `**Whop event: ${type || "unknown"}**`;
  const msg = ["--------------------------------", head, `**Amount:** ${money(amount, cur)}`, `**Client:** ${who}`, `**Email:** ${email}`, `**Product:** ${product}`, `**Payment ID:** ${pick(d, ["id"]) || "-"}`].join("\n");
  const res = await discord(hook("whop", "PAYMENTS"), msg);
  return { statusCode: 200, body: JSON.stringify({ type, discord: res }) };
};
