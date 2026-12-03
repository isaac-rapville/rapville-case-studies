// Shared helpers for the lead relay. Secrets come from Netlify environment variables only.
const GHL = "https://services.leadconnectorhq.com";
const LOCATION_ID = "X5vhNeksDDxxIECNV4Uc";

const FORMS = {
  t3QDE0tx: "artist", // Artist ads application
  hZj3Zbw6: "label",  // Label ads application
  IMNbXB1q: "organic", // Organic application (bio, YouTube, website, setters)
  NZuMGn40: "organic", // Old organic form, until every link is swapped
};

function hook(funnel, kind) {
  // DISCORD_WEBHOOKS is one JSON env var: {"artist":{"PARTIALS":"url","APPS":"url","BOOKED":"url"},"label":{...},"organic":{...}}
  try { return JSON.parse(process.env.DISCORD_WEBHOOKS || "{}")[funnel][kind]; } catch (e) { return null; }
}

async function discord(url, content) {
  if (!url) return { skipped: "no webhook set" };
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
