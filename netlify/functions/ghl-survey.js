// GHL survey relay: GHL workflow (Survey Submitted) -> webhook here -> same outputs as the Typeform relay:
// grade the tier, tag the contact, pin the answers as a note, post to Discord, send the lead to HYROS.
// Webhook URL per survey: /.netlify/functions/ghl-survey?funnel=artist (ads) | organic | label
const { hook, discord, ghl, LOCATION_ID, sourceLines, hyros, hyTag } = require("./lib");

// GHL contact custom field ids (location X5vhNeksDDxxIECNV4Uc)
const F = {
  role: "Qi63AmJExwJ9Usb20kcX",
  stage: "2jKdqquLneSfaXAJqK5l",
  obstacle: "vOFAF7xwG5o3zPNncrYy",
  release: "iPnp5R0B4bFBiMhKGhvh",
  investment: "cXPDukEi3JzgVHqS15Gg",
  credit: "mVwWy2ozdhPqkuO46pZy",
  timeline: "QI2y91ZiRTrueIkVTl3o",
  decision: "ToUH0Ej7wRMP9CRDR88i",
  setter: "uCDt3j7ipKn62GGtyeq0",
  source: "oIewWzjaOzOQPajRSfeG",
  tier: "1niJjxsiisqfvqjasfS0",
};
const LABELS = {
  role: "Are you an artist, manager, or label rep?",
  stage: "Which best describes the current stage of your music career?",
  obstacle: "What's the #1 obstacle between you and blowing up?",
  release: "When's your next release?",
  investment: "What are you ready to invest in the next 30 days?",
  credit: "What's your credit score band?",
  timeline: "What's your timeline?",
  decision: "Who else is involved in decisions about your career?",
};

const val = (v) => (Array.isArray(v) ? v.join(", ") : v == null ? "" : String(v)).trim();

// Same grading as the Typeform: T3 = $5K+ or 700+ credit, T2 = $2-5K or 600-700 credit, everyone else T1.
function grade(inv, credit) {
  const i = inv.toLowerCase(), c = credit.toLowerCase();
  if (/^\$10|^\$5/.test(i) || /^(800|700)/.test(c)) return "T3";
  if (/^\$2/.test(i) || /^600/.test(c)) return "T2";
  return "T1";
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "POST only" };
  let p = {};
  try { p = JSON.parse(event.body || "{}"); } catch (e) { return { statusCode: 400, body: "bad json" }; }
  const q = event.queryStringParameters || {};
  const funnel = (q.funnel || p.funnel || "artist").toLowerCase();
  const id = p.contact_id || p.contactId || (p.contact && p.contact.id);
  if (!id) return { statusCode: 400, body: "no contact id" };

  // Read the contact so answers come from GHL itself, not the webhook payload shape.
  const c = await ghl(`/contacts/${id}`, "GET");
  const contact = (c.data && c.data.contact) || {};
  const cf = {};
  (contact.customFields || contact.customField || []).forEach((x) => { cf[x.id] = val(x.value !== undefined ? x.value : x.fieldValue); });
  const a = {}; Object.keys(F).forEach((k) => { a[k] = cf[F[k]] || ""; });

  const attr = contact.attributionSource || {};
  const h = {
    source: a.source || q.source || "",
    setter: a.setter || q.setter || "",
    utm_source: attr.utmSource || "", utm_medium: attr.utmMedium || "", utm_campaign: attr.campaign || attr.utmCampaign || "",
    utm_term: attr.utmTerm || "", utm_content: attr.utmContent || "", ad_id: attr.adId || attr.adID || "",
  };
  // Organic links carry the channel in utm_source (ig-bio, youtube, website, setter); ads links carry utm_source=meta.
  if (!h.source && h.utm_source && h.utm_source !== "meta") h.source = h.utm_source.toLowerCase();
  if (!h.setter && h.source === "setter" && h.utm_content) h.setter = h.utm_content.toLowerCase();
  if (funnel === "artist" && !h.source) h.source = "ads-artist";

  // Partial mode: GHL workflow "Contact Created" -> wait 15 min -> webhook ?stage=partial.
  // Only alerts for contacts that came from a GHL survey and never finished it.
    // "partial qualifier submission" is the tag the Phone Setters Assignment workflow already uses for Typeform partials,
    // so GHL survey partials get a dialer and an opportunity the same way.
  if ((q.stage || "").toLowerCase() === "partial") {
    const ctags = (contact.tags || []).map((t) => String(t).toLowerCase());
    const srcText = [contact.source, attr.medium, attr.utmMedium, attr.sessionSource, (contact.lastAttributionSource || {}).medium].filter(Boolean).join(" ");
    const fromSurvey = /survey|artist application/i.test(srcText);
    if (ctags.includes("gs-completed") || ctags.some((t) => t.startsWith("tf-")) || a.investment || !fromSurvey)
      return { statusCode: 200, body: JSON.stringify({ skipped: true, completed: ctags.includes("gs-completed"), fromSurvey, srcText }) };
    const pf = (/organic/i.test(srcText) || (h.utm_source && h.utm_source !== "meta")) ? "organic" : funnel;
    const psrc = h.source || (pf === "organic" ? "organic" : "ads-" + pf);
    const pname = [contact.firstName, contact.lastName].filter(Boolean).join(" ") || "-";
    await ghl(`/contacts/${id}/tags`, "POST", { tags: [`funnel-${pf}`, "gs-partial", "partial qualifier submission", `src-${psrc}`].concat(h.setter ? [`setter-${h.setter.toLowerCase()}`] : []) });
    await ghl(`/contacts/${id}/notes`, "POST", { body: `GHL survey partial (${pf}) - started, did not finish\n${sourceLines(pf, h).join("\n")}` });
    const pmsg = [
      "--------------------------------",
      "**Partial application (GHL survey) - started, did not finish. Call now.**",
      `**Name:** ${pname}`,
      `**Phone:** ${contact.phone || "-"}`,
      `**Email:** ${contact.email || "-"}`,
      ...sourceLines(pf, h).map((x) => `**${x.split(": ")[0]}:** ${x.split(": ").slice(1).join(": ")}`),
    ].join("\n");
    const pd = await discord(hook(pf, "PARTIALS"), pmsg);
    let phy = { skipped: "no email" };
    if (contact.email) phy = await hyros("leads", { email: contact.email, firstName: contact.firstName || undefined, phoneNumbers: contact.phone ? [contact.phone] : undefined, tags: [hyTag("funnel-" + pf), hyTag("gs-partial"), hyTag("src-" + psrc)], leadStage: "Lead" });
    return { statusCode: 200, body: JSON.stringify({ partial: true, funnel: pf, discord: pd, hyros: phy, srcText }) };
  }

  const tier = grade(a.investment, a.credit);
  const first = contact.firstName || p.first_name || "";
  const email = contact.email || p.email || "";
  const phone = contact.phone || p.phone || "";
  const source = h.source || (funnel === "organic" ? "organic" : "ads-" + funnel);
  const track = sourceLines(funnel, h);
  const fundsMismatch = /lack of funds/i.test(a.obstacle) && tier === "T3";

  const lines = Object.keys(LABELS).filter((k) => a[k]).map((k) => `- ${LABELS[k]}: ${a[k]}`);
  const noteBody = `GHL survey application (${funnel}) - COMPLETED - ${tier}\n${track.join("\n")}${fundsMismatch ? "\nFLAG: said lack of funds but picked a $5K+ budget or 700+ credit" : ""}\n\n${lines.join("\n")}`;

  // GHL: tags, tier field, note.
  const tags = [`funnel-${funnel}`, "gs-completed", `src-${source}`, `tier-${tier.toLowerCase()}`];
  if (h.setter) tags.push(`setter-${h.setter.toLowerCase()}`);
  if (fundsMismatch) tags.push("flag-funds-mismatch");
  const tagRes = await ghl(`/contacts/${id}/tags`, "POST", { tags });
  const upd = await ghl(`/contacts/${id}`, "PUT", { customFields: [{ id: F.tier, field_value: tier }] });
  const note = await ghl(`/contacts/${id}/notes`, "POST", { body: noteBody });

  // Discord: applications channel for the funnel.
  const dlines = Object.keys(LABELS).filter((k) => a[k]).flatMap((k) => [`**${LABELS[k]}**`, a[k], ""]);
  const msg = [
    "--------------------------------",
    `**New ${tier} application (GHL survey)**`,
    `**Name:** ${[contact.firstName, contact.lastName].filter(Boolean).join(" ") || first || "-"}`,
    `**Phone:** ${phone || "-"}`,
    `**Email:** ${email || "-"}`,
    ...track.map((x) => `**${x.split(": ")[0]}:** ${x.split(": ").slice(1).join(": ")}`),
    fundsMismatch ? "**FLAG:** said lack of funds but picked a $5K+ budget or 700+ credit" : "",
    "",
    "**FULL FORM**",
    "",
    ...dlines,
  ].filter((x, i, arr) => x !== "" || arr[i - 1] !== "").join("\n");
  const d = await discord(hook(funnel, "APPS"), msg);

  // HYROS: same lead stages as the Typeform relay.
  let hy = { skipped: "no email" };
  if (email) {
    const htags = [hyTag("funnel-" + funnel), hyTag("gs-completed"), hyTag("src-" + source), hyTag("tier-" + tier)];
    if (h.setter) htags.push(hyTag("setter-" + h.setter));
    hy = await hyros("leads", { email, firstName: first || undefined, phoneNumbers: phone ? [phone] : undefined, tags: htags, leadStage: tier === "T1" ? "Lead" : "MQL" });
  }

  return { statusCode: 200, body: JSON.stringify({ funnel, tier, fundsMismatch, tags: tagRes.status, field: upd.status, note: note.status, discord: d, hyros: hy, loc: LOCATION_ID }) };
};
