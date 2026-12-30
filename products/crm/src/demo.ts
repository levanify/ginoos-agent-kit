import { Store } from "./store.js";
import { day } from "./schema.js";
export function seed(store: Store, token: string) {
  const create = (kind: string, data: unknown) =>
    store.run(token, "POST", "/" + kind, data, undefined, "demo");
  const examples = [
    [
      "Olivia Bennett",
      "Northstar",
      "Managing Partner",
      "Send the revised term sheet",
      "Meeting",
      "Discussed the round and agreed to share updated terms.",
      -2,
    ],
    [
      "Ethan Park",
      "Forma",
      "CEO",
      "Schedule product walkthrough",
      "Email",
      "Ethan asked for a demo with his engineering lead.",
      0,
    ],
    [
      "Sofia Rossi",
      "Arcadia",
      "Head of Finance",
      "Share Q3 portfolio update",
      "Call",
      "Sofia requested the latest portfolio figures.",
      0,
    ],
    [
      "Julian Hayes",
      "Orbit Labs",
      "Founder",
      "Review diligence questions",
      "Meeting",
      "Reviewed hiring plans and operating costs.",
      1,
    ],
    [
      "Maya Chen",
      "Meridian",
      "Principal",
      "Introduce Maya to the investment team",
      "Introduction",
      "Met through the founder network.",
      2,
    ],
    [
      "Sam Rivera",
      "Canopy",
      "VP Sales",
      "Follow up on proposal",
      "Email",
      "Sent a draft implementation plan.",
      4,
    ],
    [
      "Amelia Brooks",
      "Alpine Ventures",
      "Partner",
      "Confirm investor meeting",
      "Call",
      "Talked about the next fund.",
      5,
    ],
    [
      "Noor Khan",
      "Lumen",
      "Director",
      "Send the company deck",
      "Meeting",
      "Agreed to send the company deck.",
      7,
    ],
  ] as const;
  const stages = [
    "Diligence",
    "Discovery",
    "Soft circle",
    "Screening",
    "Sourced",
    "Proposal",
    "Meeting",
    "Qualified",
  ];
  examples.forEach(([name, company, title, task, channel, notes, due], i) => {
    const org = create("companies", {
      name: company,
      domain: company.toLowerCase().replaceAll(" ", "") + ".example",
      sector: ["Finance", "Software", "Energy"][i % 3],
    });
    const p = create("people", {
      name,
      title,
      email: name.split(" ")[0].toLowerCase() + "@" + org.domain,
      companyId: org.id,
    });
    const pipeline = [
      "Investment",
      "Sales",
      "Fundraising",
      "Investment",
      "Investment",
      "Sales",
      "Fundraising",
      "Sales",
    ][i];
    const deal = create("deals", {
      name:
        company +
        " " +
        (pipeline === "Sales"
          ? "annual plan"
          : pipeline === "Investment"
            ? "Series A"
            : "Fund II"),
      pipeline,
      companyId: org.id,
      stage: stages[i],
      amount:
        [1200000, 85000, 750000, 600000, 300000, 120000, 500000, 45000][i] *
        100,
      roles: [{ personId: p.id, role: title }],
    });
    create("interactions", {
      name: channel + " with " + name,
      notes,
      channel,
      occurredAt: new Date(Date.now() - (i * 7 + 1) * 3600000).toISOString(),
      personIds: [p.id],
      companyIds: [org.id],
      dealIds: [deal.id],
      followUp: {
        name: task,
        due: day(due),
        priority: i === 0 ? "High" : "Normal",
      },
    });
  });
}
