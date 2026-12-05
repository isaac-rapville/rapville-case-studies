// GHL workflow webhook (appointment booked) -> Discord calls-booked channel for the right funnel,
// with the lead's source and full Typeform answers pulled from the contact's GHL note.
const { hook, discord, ghl } = require("./lib");
const ISAAC = "mx31Crd6S261OYPrc4uM";

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return { statusCode: 405, body: "POST only" };
  let p = {};
  try { p = JSON.parse(event.body || "{}"); } catch (e) { return { statusCode: 400, body: "bad json" }; }
  const cal = p.calendar || {};
  if (!cal.startTime && !cal.calendarName) return { statusCode: 400, body: "not a booking" };
  const tags = (Array.isArray(p.tags) ? p.tags : String(p.tags || "").split(",")).map((t) => t.trim().toLowerCase());
  const calName = cal.calendarName || cal.title || "";
  let funnel = "organic";
  if (tags.includes("funnel-label") || /label/i.test(calName)) funnel = "label";
  else if (tags.includes("funnel-artist")) funnel = "artist";

  // Pull the Typeform note (source block + every answer) from the contact.
  let source = [], answers = [];
  const id = p.contact_id || p.contactId || (p.contact && p.contact.id);
  if (id) {
    const n = await ghl(`/contacts/${id}/notes`, "GET");
    const notes = ((n.data && n.data.notes) || []).filter((x) => /^(Typeform|GHL survey) (application|partial)/.test(x.body || ""));
    notes.sort((a, b) => new Date(b.dateAdded) - new Date(a.dateAdded));
    const note = notes.find((x) => /^(Typeform|GHL survey) application/.test(x.body)) || notes[0];
    if (note) {
      const [head, ...rest] = note.body.split("\n\n");
      source = head.split("\n").slice(1).filter(Boolean);
      answers = rest.join("\n\n").split("\n").filter(Boolean);
    }
  }
  const pick = (pre) => (tags.find((t) => t.startsWith(pre)) || "").slice(pre.length);
  if (!source.length) {
    const src = pick("src-"), setter = pick("setter-");
    source = [setter ? `Source: ORGANIC - Instagram DM setter: ${setter}` : src ? `Source: ${src.startsWith("ads") ? "ADS - " + funnel + " funnel" : "ORGANIC - " + src}` : "Source: not tagged (booked without the form)"];
  }

  const start = cal.startTime ? new Date(cal.startTime) : null;
  const unix = start && !isNaN(start) ? Math.floor(start.getTime() / 1000) : null;
  const msg = [
    "--------------------------------",
    `**Call booked${pick("tier-") ? " - " + pick("tier-").toUpperCase() : ""}**`,
    `**Name:** ${p.full_name || [p.first_name, p.last_name].filter(Boolean).join(" ") || "-"}`,
    `**Phone:** ${p.phone || "-"}`,
    `**Email:** ${p.email || "-"}`,
    `**Calendar:** ${calName || "-"}`,
    `**When:** ${unix ? `<t:${unix}:F> (<t:${unix}:R>)` : cal.startTime || "-"}`,
    ...source.map((x) => `**${x.split(": ")[0]}:** ${x.split(": ").slice(1).join(": ")}`),
    "",
    answers.length ? "**FULL FORM**" : "No Typeform answers found on this contact.",
    "",
    ...answers.flatMap((l) => { const x = l.replace(/^- /, ""); const i = x.indexOf(": "); return i > 0 ? [`**${x.slice(0, i)}**`, x.slice(i + 2) || "-", ""] : [x, ""]; }),
  ].join("\n");
  const d = await discord(hook(funnel, "BOOKED"), msg);
  // Isaac's own calendar: also post to the "Isaac Booked Calls" channel (DISCORD_WEBHOOKS key isaac.BOOKED) for him and Dreanna.
  let isaacPost = null;
  if (id) {
    const a = await ghl(`/contacts/${id}/appointments`, "GET");
    const evs = (a.data && (a.data.events || a.data.appointments)) || [];
    const ev = evs.find((e) => cal.startTime && e.startTime && new Date(e.startTime).getTime() === new Date(cal.startTime).getTime())
      || evs.sort((x, y) => new Date(y.dateAdded || y.startTime) - new Date(x.dateAdded || x.startTime))[0];
    const owner = (ev && (ev.assignedUserId || ev.userId)) || p.assigned_to || p.assignedTo || (p.user && p.user.id);
    if (owner === ISAAC) isaacPost = await discord(hook("isaac", "BOOKED"), msg);
  }
  // Booked calls reach HYROS through its native GoHighLevel integration (calendar events), so the relay does not send them again.
  return { statusCode: 200, body: JSON.stringify({ funnel, discord: d, isaac: isaacPost, form: answers.length }) };
};
