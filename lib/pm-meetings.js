// Meetings for Performance Marketing: taken straight from the Sales Portal's saved snapshot, so the two always agree.
// Booked = a lead that booked a call through HubSpot's meeting tool (the Sales Portal's "Booked Call"). Taken = a counted discovery call (the Sales Portal's own rules); it is TAKEN when it was held (Granola recorded it or a post-call
// sequence went out). Its source (Meta / Google / ...) is the lead's source, so meetings are known per platform, not per campaign.
const service = require('./service');

async function load() {
  const snap = await service.snapshot();
  const list = (snap && snap.data && snap.data.meetings) || [];
  const leads = (snap && snap.data && snap.data.leads) || [];
  return { updatedAt: (snap && snap.updatedAt) || null, booked: leads.filter((l) => l.booked).map((l) => ({ date: l.date, platform: l.source, country: l.country, rep: l.rep })), meetings: list.map((m) => ({ id: m.id, date: m.date, platform: m.source, rep: m.rep, country: m.country, taken: !!(m.granola || m.postCallSent) })) };
}
module.exports = { load };
