import { Crm } from "./crm.ts";
import type { Database } from "./database.ts";
import { localDirectory } from "./directory.ts";
import { LOCAL } from "./members.ts";
import { day } from "./schema.ts";

/** Name, company, sector, title, pipeline, stage, amount, channel, notes, next action, due in days. */
const examples = [
  [
    "Olivia Bennett",
    "Northstar",
    "Finance",
    "Managing Partner",
    "Investment",
    "Diligence",
    1200000,
    "Meeting",
    "Discussed the round and agreed to share updated terms.",
    "Send the revised term sheet",
    -2,
  ],
  [
    "Ethan Park",
    "Forma",
    "Software",
    "CEO",
    "Sales",
    "Discovery",
    85000,
    "Email",
    "Ethan asked for a demo with his engineering lead.",
    "Schedule product walkthrough",
    0,
  ],
  [
    "Sofia Rossi",
    "Arcadia",
    "Energy",
    "Head of Finance",
    "Fundraising",
    "Soft circle",
    750000,
    "Call",
    "Sofia requested the latest portfolio figures.",
    "Share Q3 portfolio update",
    0,
  ],
  [
    "Julian Hayes",
    "Orbit Labs",
    "Finance",
    "Founder",
    "Investment",
    "Screening",
    600000,
    "Meeting",
    "Reviewed hiring plans and operating costs.",
    "Review diligence questions",
    1,
  ],
  [
    "Maya Chen",
    "Meridian",
    "Software",
    "Principal",
    "Investment",
    "Sourced",
    300000,
    "Introduction",
    "Met through the founder network.",
    "Introduce Maya to the investment team",
    2,
  ],
  [
    "Sam Rivera",
    "Canopy",
    "Energy",
    "VP Sales",
    "Sales",
    "Proposal",
    120000,
    "Email",
    "Sent a draft implementation plan.",
    "Follow up on proposal",
    4,
  ],
  [
    "Amelia Brooks",
    "Alpine Ventures",
    "Finance",
    "Partner",
    "Fundraising",
    "Meeting",
    500000,
    "Call",
    "Talked about the next fund.",
    "Confirm investor meeting",
    5,
  ],
  [
    "Noor Khan",
    "Lumen",
    "Software",
    "Director",
    "Sales",
    "Qualified",
    45000,
    "Meeting",
    "Agreed to send the company deck.",
    "Send the company deck",
    7,
  ],
] as const;
const pursuit = {
  Sales: "annual plan",
  Investment: "Series A",
  Fundraising: "Fund II",
};

/** Fills the demo with fictional work of one member. */
export async function seed(db: Database, member: string) {
  const crm = new Crm(
    db,
    { organization: LOCAL, member, write: true, via: "demo" },
    localDirectory,
  );
  for (const [i, example] of examples.entries()) {
    const [
      name,
      company,
      sector,
      title,
      pipeline,
      stage,
      amount,
      channel,
      notes,
      next,
      due,
    ] = example;
    const domain = `${company.toLowerCase().replaceAll(" ", "")}.example`;
    const employer = await crm.create("companies", {
      name: company,
      domain,
      sector,
    });
    const person = await crm.create("people", {
      name,
      title,
      email: `${name.toLowerCase().replace(/ .*/, "")}@${domain}`,
      companyId: employer.id,
    });
    const deal = await crm.create("deals", {
      name: `${company} ${pursuit[pipeline]}`,
      pipeline,
      companyId: employer.id,
      stage,
      amount: amount * 100,
      roles: [{ personId: person.id, role: title }],
    });
    await crm.create("interactions", {
      name: `${channel} with ${name}`,
      notes,
      channel,
      occurredAt: new Date(Date.now() - (i * 7 + 1) * 3600000).toISOString(),
      personIds: [person.id],
      companyIds: [employer.id],
      dealIds: [deal.id],
      followUp: {
        name: next,
        due: day(due),
        priority: i === 0 ? "High" : "Normal",
      },
    });
  }
}
