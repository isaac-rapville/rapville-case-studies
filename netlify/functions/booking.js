// GHL workflow webhook (appointment booked) -> Discord calls-booked channel for the right funnel.
const { hook, discord } = require("./lib");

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

  const start = cal.startTime ? new Date(cal.startTime) : null;
  const unix = start && !isNaN(start) ? Math.floor(start.getTime() / 1000) : null;
  const pick = (pre) => (tags.find((t) => t.startsWith(pre)) || "").slice(pre.length);
  const msg = [
    "--------------------------------",
    "**Call booked**",
    `**Name:** ${p.full_name || [p.first_name, p.last_name].filter(Boolean).join(" ") || "-"}`,
    `**Phone:** ${p.phone || "-"}`,
    `**Email:** ${p.email || "-"}`,
    `**Calendar:** ${calName || "-"}`,
    `**When:** ${unix ? `<t:${unix}:F> (<t:${unix}:R>)` : cal.startTime || "-"}`,
    pick("tier-") && `**Tier:** ${pick("tier-").toUpperCase()}`,
    pick("src-") && `**Source:** ${pick("src-")}`,
    pick("setter-") && `**Setter:** ${pick("setter-")}`,
    "Full form answers are in the contact's notes in GHL.",
  ].filter(Boolean).join("\n");
  const d = await discord(hook(funnel, "BOOKED"), msg);
  return { statusCode: 200, body: JSON.stringify({ funnel, discord: d }) };
};
