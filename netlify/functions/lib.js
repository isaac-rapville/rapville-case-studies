// Shared helpers for the lead relay. Secrets come from Netlify environment variables only.
const GHL = "https://services.leadconnectorhq.com";
const LOCATION_ID = "X5vhNeksDDxxIECNV4Uc";

const FORMS = {
  t3QDE0tx: "artist", // Artist ads application
  hZj3Zbw6: "label",  // Label ads application
  IMNbXB1q: "organic", // Organic application (bio, YouTube, website, setters)
  NZuMGn40: "organic", // Old organic form, until every link is swapped
};

function readHooks() {
  let raw = (process.env.DISCORD_WEBHOOKS || "").trim();
  if (!raw) return { error: "DISCORD_WEBHOOKS empty or not visible to functions" };
  raw = raw.replace(/\s+/g, ""); // keys and webhook URLs never contain whitespace; strips line breaks from pasting
  raw = raw.replace(/[\u201C\u201D\u2033]/g, '"').replace(/[\u2018\u2019]/g, "'");
  if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"{') && raw.endsWith('}"'))) raw = raw.slice(1, -1);
  for (let i = 0; i < 3 && raw.endsWith("}"); i++) { try { return { map: JSON.parse(raw) }; } catch (e) { if (!/position (\d+)/.test(e.message) || +e.message.match(/position (\d+)/)[1] !== raw.length - 1) break; raw = raw.slice(0, -1); } } // tolerate extra closing braces from pasting
  try { return { map: JSON.parse(raw) }; }
  catch (e) {
    const m = String(e.message).match(/position (\d+)/); const pos = m ? +m[1] : -1;
    const code = pos >= 0 ? raw.charCodeAt(pos) : -1;
    return { error: "DISCORD_WEBHOOKS is not valid JSON (length " + raw.length + ", error at " + pos + ", char code " + code + ", prev code " + (pos > 0 ? raw.charCodeAt(pos - 1) : -1) + ")" };
  }
}

function hook(funnel, kind) {
  // DISCORD_WEBHOOKS is one JSON env var: {"artist":{"PARTIALS":"url","APPS":"url","BOOKED":"url"},"label":{...},"organic":{...}}
  const h = readHooks();
  if (h.error) return { reason: h.error };
  const url = h.map && h.map[funnel] && h.map[funnel][kind];
  return url || { reason: "no " + funnel + "." + kind + " key; top-level keys: " + Object.keys(h.map || {}).join(",") };
}

async function discord(url, content) {
  if (!url || typeof url !== "string") return { skipped: (url && url.reason) || "no webhook set" };
  const body = { content: content.length > 1990 ? content.slice(0, 1987) + "..." : content, allowed_mentions: { parse: [] } };
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status };
}

async function ghl(path, method, body) {
  const token = process.env.GHL_TOKEN;
  if (!token) return { skipped: "no GHL token set" };
  const r = await fetch(GHL + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await r.json(); } catch (e) {}
  return { status: r.status, data };
}

module.exports = { FORMS, hook, discord, ghl, LOCATION_ID };
