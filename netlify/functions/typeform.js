// Typeform webhook (completed and partial responses) -> GHL contact + note -> Discord channel.
const { FORMS, hook, discord, ghl, LOCATION_ID, sourceLines, hyros, hyTag } = require("./lib");

function answerText(a) {
  switch (a.type) {
    case "choice": return a.choice && (a.choice.label || a.choice.other) || "";
    case "choices": return ((a.choices && a.choices.labels) || []).concat(a.choices && a.choices.other ? [a.choices.other] : []).join(", ");
    case "email": return a.email;
    case "phone_number": return a.phone_number;
    case "number": return String(a.number);
    case "boolean": return a.boolean ? "Yes" : "No";
    case "date": return a.date;
    case "url": return a.url;
    default: return a.text || "";
  }
}

const clean = (s) => String(s || "").replace(/\*/g, "").replace(/\{\{[^}]+\}\}/g, "").replace(/\s+/g, " ").trim();

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "POST only" };
  let payload = {};
  try { payload = JSON.parse(event.body || "{}"); } catch (e) { return { statusCode: 400, body: "bad json" }; }
  const fr = payload.form_response || {};
  if (!FORMS[fr.form_id]) return { statusCode: 400, body: "unknown form" };
  const partial = payload.event_type === "form_response_partial";
  const funnel = FORMS[fr.form_id];
  const titles = {};
  ((fr.definition && fr.definition.fields) || []).forEach((f) => { titles[f.id] = clean(f.title); });

  let first = "", email = "", phone = "";
  const lines = [];
  const dlines = []; // Discord: question in bold, answer underneath, blank line between
  (fr.answers || []).forEach((a) => {
    const t = titles[a.field.id] || a.field.ref;
    const v = answerText(a);
    if (a.type === "email") email = v;
    if (a.type === "phone_number") phone = v;
    if (!first && a.type === "text" && /name/i.test(t + " " + a.field.ref)) first = v;
    lines.push(`- ${t}: ${clean(v)}`);
    dlines.push(`**${t}**`, clean(v) || "-", "");
  });

  const h = fr.hidden || {};
  const endRef = (fr.ending && fr.ending.ref) || "";
  const tier = { end_t3: "T3", end_t2: "T2", end_t1: "T1", end_label: "LABEL", end_label_t1: "T1", end_org_t3: "T3", end_org_t2: "T2" }[endRef] || (funnel === "label" ? "LABEL" : "");
  const source = h.source || (funnel === "organic" ? "organic" : "ads-" + funnel);
  const status = partial ? "PARTIAL - did not finish" : tier ? `COMPLETED - ${tier}` : "COMPLETED - not qualified";

  const tags = [`funnel-${funnel}`, partial ? "tf-partial" : "tf-completed", `src-${source}`];
  if (tier) tags.push(`tier-${tier.toLowerCase()}`);
  if (h.setter) tags.push(`setter-${h.setter}`);

  const track = sourceLines(funnel, h);

  const noteBody = `Typeform ${partial ? "partial" : "application"} (${funnel}) - ${status}\n${track.join("\n")}\n\n${lines.join("\n")}`;

  // GHL: create or update the contact, then pin every answer as a note on it.
  let ghlResult = { skipped: "no email or phone" };
  if (email || phone) {
    const up = await ghl("/contacts/upsert", "POST", {
      locationId: LOCATION_ID, firstName: first || undefined, email: email || undefined, phone: phone || undefined,
      source: `Typeform - ${funnel}`, tags,
    });
    const id = up.data && up.data.contact && up.data.contact.id;
    ghlResult = { upsert: up.status };
    if (id) ghlResult.note = (await ghl(`/contacts/${id}/notes`, "POST", { body: noteBody })).status;
  }

  // Discord: partials to the partials channel, completed ones to applications.
  const header = partial ? "**Started the form, did not finish - dial now**" : tier ? `**New ${tier} application**` : "**New application (did not qualify)**";
  const msg = [
    "--------------------------------",
    header,
    `**Name:** ${first || "-"}`,
    `**Phone:** ${phone || "-"}`,
    `**Email:** ${email || "-"}`,
    ...track.map((x) => `**${x.split(": ")[0]}:** ${x.split(": ").slice(1).join(": ")}`),
    "",
    "**FULL FORM**",
    "",
    ...dlines,
  ].join("\n");
  const d = await discord(hook(funnel, partial ? "PARTIALS" : "APPS"), msg);

  // HYROS: one lead per application, tagged with funnel, status, tier and source.
  let hy = { skipped: "no email" };
  if (email) {
    const htags = [hyTag("funnel-" + funnel), hyTag(partial ? "tf-partial" : "tf-completed"), hyTag("src-" + source)];
    if (tier) htags.push(hyTag("tier-" + tier));
    if (h.setter) htags.push(hyTag("setter-" + h.setter));
    // Hyros lead stage: partial = Subscriber, completed T1 / not qualified = Lead, T2 / T3 / label = MQL. GHL moves it on (SQL, Opportunity, Customer).
    const leadStage = partial ? "Subscriber" : (tier && tier !== "T1") ? "MQL" : "Lead";
    hy = await hyros("leads", { email, firstName: first || undefined, phoneNumbers: phone ? [phone] : undefined, tags: htags, leadStage });
  }

  return { statusCode: 200, body: JSON.stringify({ funnel, partial, tier, ghl: ghlResult, discord: d, hyros: hy }) };
};
