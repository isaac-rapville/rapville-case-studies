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
  // Discord caps a message at 2000 characters: split long ones on line breaks.
  const parts = []; let cur = "";
  for (const line of content.split("\n")) {
    const l = line.length > 1900 ? line.slice(0, 1897) + "..." : line;
    if ((cur + "\n" + l).length > 1900) { parts.push(cur); cur = l; } else cur = cur ? cur + "\n" + l : l;
  }
  if (cur) parts.push(cur);
  let status = null;
  for (const c of parts) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: c, allowed_mentions: { parse: [] } }) });
    status = r.status;
  }
  return { status, messages: parts.length };
}

const cap = (x) => String(x || "").replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim();

// Plain-English lead source. h = Typeform hidden fields (source, setter, utm_*, ad_id).
function sourceLines(funnel, h) {
  h = h || {};
  const src = String(h.source || "").toLowerCase();
  const isAds = h.utm_source === "meta" || src.startsWith("ads");
  if (isAds) {
    const f = funnel === "label" || src === "ads-label" ? "Label funnel" : "Artist funnel";
    return [
      `Source: ADS - ${f}`,
      h.utm_campaign && `Campaign: ${h.utm_campaign}`,
      h.utm_term && `Ad set: ${h.utm_term}`,
      h.utm_content && `Ad: ${h.utm_content}`,
      h.ad_id && `Ad ID: ${h.ad_id}`,
      !h.utm_term && !h.utm_content && "Ad set / ad: not tracked yet",
    ].filter(Boolean);
  }
  if (src === "caller") return [`Source: CALL SETTER - booked by ${h.setter ? cap(h.setter) : "name missing"} (follow-up call)`];
  if (src === "setter" || h.setter) return [`Source: ORGANIC - Instagram DM setter: ${h.setter ? cap(h.setter) : "name missing"}`];
  if (src === "ig-bio") return ["Source: ORGANIC - Instagram (link in bio)"];
  if (src === "youtube") return ["Source: ORGANIC - YouTube"];
  if (src === "website") return ["Source: ORGANIC - Website"];
  return [`Source: ORGANIC - ${src ? cap(src) : "not tagged (old link)"}`];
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

// HYROS: leads and booked calls, so ad spend ties to calls and cash. Key lives in Netlify env HYROS_API_KEY.
async function hyros(path, body) {
  const key = process.env.HYROS_API_KEY;
  if (!key) return { skipped: "no HYROS_API_KEY" };
  try {
    const r = await fetch("https://api.hyros.com/v1/api/v1.0/" + path, {
      method: "POST",
      headers: { "API-Key": key, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    let t = ""; try { t = (await r.text()).slice(0, 300); } catch (e) {}
    return { status: r.status, body: r.ok ? undefined : t };
  } catch (e) { return { error: String(e).slice(0, 200) }; }
}
const hyTag = (s) => "!" + String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

module.exports = { FORMS, hook, discord, ghl, LOCATION_ID, sourceLines, hyros, hyTag };
