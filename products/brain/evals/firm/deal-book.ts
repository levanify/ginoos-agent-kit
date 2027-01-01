/** The direct deals of the firm, as they really were. `deals.ts` writes the mails and papers about them. */
import { ashgrove, corvane, oldmoor, team, tessellate } from "./cast.js";
import { day, type Person } from "./world.js";

const { ingrid, devraj, clara, tomasz, yasmin, kofi, lina, greta } = team;

interface AddBack {
  what: string;
  amount: number;
  /** Why our accountants would not have it. */ no?: string;
}
interface Voice {
  name: string;
  was: string;
  says: string[];
}
interface Reference {
  customer: string;
  picked: "management" | "us";
  score: number;
  says: string[];
}
/** Something management said it would do, and how it went. */
interface Promise_ {
  what: string;
  by: string;
  made: "presentation" | "founder mail";
  outcome: string;
  kept: boolean;
  on: string;
}
export interface Deal {
  id: string;
  code: string;
  real: string;
  domain: string;
  what: string;
  where: string;
  start: string;
  lead: Person;
  second: Person;
  analyst: Person;
  bank: string;
  banker: Person;
  founder: string;
  cfo: string;
  why: string;
  /** What the bank's papers say. */
  revenue: [number, number];
  ltm: number;
  bankEbitda: number;
  reported: number;
  addBacks: AddBack[];
  bankDebt: number;
  debtLike: { what: string; amount: number }[];
  top: { customer: string; share: number; group: string; groupShare: number };
  churn: { logo: number; revenue: number };
  staff: number;
  contractors: number;
  firstBid: [number, number];
  bidDay: string;
  movedTo?: { day: string; why: string };
  stop: "screen" | "first bid" | "committee" | "outbid" | "live" | "closed";
  /** Why we passed, and what we told the bank. */
  passed?: { real: string[]; told: string; on: string };
  outbid?: { by: string; at: number; ours: number; walk: number };
  committee?: {
    conditions: { text: string; met: string | null }[];
    against: Person;
    because: string;
    walk: number;
    /** When it met, if not just before the bid. */ on?: string;
  };
  terms?: {
    letter: number;
    drafted: { cap: number; peg: number };
    signed: { price: number; cap: number; peg: number; escrow: number };
    closing: { price: number; because: string };
    signedOn: string;
    closedOn: string;
    stake: string;
    dilutedStake: string;
  };
  changeOfControl?: string[];
  experts?: Voice[];
  references?: Reference[];
  promises?: Promise_[];
}

export const deals: Deal[] = [
  {
    id: "falcon",
    code: "Project Falcon",
    real: "Veridane Diagnostics",
    domain: "veridane.example",
    what: "a chain of 41 medical testing laboratories",
    where: "Malaysia and Thailand",
    start: "2025-08-11",
    lead: ingrid,
    second: devraj,
    analyst: clara,
    bank: "Corvane Partners",
    banker: corvane("Daniel Koh", "director, Corvane Partners"),
    founder: "Dr Aminah Zulkarnain",
    cfo: "Pravin Nair",
    why: "the founder wants to retire within three years",
    revenue: [61.8, 70.4],
    ltm: 74.9,
    reported: 13.1,
    bankEbitda: 17.6,
    bankDebt: 22.4,
    addBacks: [
      { what: "one-off relocation of the Penang laboratory", amount: 1.2 },
      { what: "founder family salaries", amount: 0.9 },
      {
        what: "run-rate savings from a planned reagent contract",
        amount: 1.6,
        no: "the contract is not signed and the saving has never been seen in the accounts",
      },
      {
        what: "pandemic testing staff costs",
        amount: 0.8,
        no: "the staff are still employed and now do routine work",
      },
    ],
    debtLike: [
      { what: "unpaid corporate tax for 2024", amount: 1.7 },
      { what: "deferred payment for the Ipoh laboratories", amount: 2.3 },
    ],
    top: {
      customer: "Sentosa Medical Centre",
      share: 11,
      group: "the Lotus Bay hospital group",
      groupShare: 27,
    },
    churn: { logo: 4, revenue: 9 },
    staff: 1120,
    contractors: 260,
    firstBid: [165, 185],
    bidDay: "2025-09-19",
    movedTo: { day: "2025-11-28", why: "the vendor accountants need another two weeks" },
    stop: "closed",
    committee: {
      conditions: [
        {
          text: "a signed extension of the Lotus Bay supply contract to at least the end of 2028",
          met: "2025-12-15",
        },
        { text: "a tax indemnity from the founder for 2022 to 2024", met: "2025-12-19" },
        {
          text: "a finance director with listed company experience hired within six months of closing",
          met: null,
        },
      ],
      against: greta,
      because:
        "more than a quarter of revenue sits with one hospital group that is building its own laboratory",
      walk: 182,
    },
    terms: {
      letter: 176,
      drafted: { cap: 10, peg: 8.4 },
      signed: { price: 171.5, cap: 18, peg: 9.1, escrow: 8.5 },
      closing: { price: 169.2, because: "working capital came in US$2.3m below the agreed level" },
      signedOn: "2025-12-19",
      closedOn: "2026-02-02",
      stake: "80%",
      dilutedStake: "76.4%",
    },
    changeOfControl: ["the Lotus Bay group supply contract", "the Bangkok headquarters lease"],
    experts: [
      {
        name: "Suresh Pillai",
        was: "procurement head at a Malaysian hospital group until 2024",
        says: [
          "hospitals switch laboratories mainly over turnaround time, not price",
          "Lotus Bay has bought land in Shah Alam for its own central laboratory, to open in 2028",
        ],
      },
      {
        name: "Daniel Koh",
        was: "regional sales manager at a reagent supplier until 2023",
        says: [
          "reagent prices will rise 3% to 5% a year",
          "Veridane pays its suppliers later than its peers do",
        ],
      },
    ],
    references: [
      {
        customer: "Sentosa Medical Centre",
        picked: "management",
        score: 9,
        says: ["would sign again without a tender"],
      },
      {
        customer: "Klinik Harmoni",
        picked: "us",
        score: 5,
        says: [
          "results arrive late about twice a month",
          "has asked for an online portal for two years",
        ],
      },
    ],
    promises: [
      {
        what: "the online results portal",
        by: "2026-06-30",
        made: "presentation",
        outcome: "has slipped to the first quarter of 2027, because the vendor was changed",
        kept: false,
        on: "2026-07-14",
      },
      {
        what: "accreditation of the Chiang Mai laboratory",
        by: "2026-09-30",
        made: "founder mail",
        outcome: "was granted on 8 September 2026",
        kept: true,
        on: "2026-09-10",
      },
    ],
  },
  {
    id: "juniper",
    code: "Project Juniper",
    real: "Oaklume Software",
    domain: "oaklume.example",
    what: "a maker of scheduling software for building sites",
    where: "the Nordics and Germany",
    start: "2025-09-08",
    lead: yasmin,
    second: kofi,
    analyst: lina,
    bank: "Tessellate Advisory",
    banker: tessellate("Margit Sorensen", "managing director, Tessellate Advisory"),
    founder: "Emil Brandvold",
    cfo: "Saskia Dorn",
    why: "it wants money to enter France and Poland",
    revenue: [14.2, 21.6],
    ltm: 25.3,
    reported: -3.4,
    bankEbitda: -1.1,
    bankDebt: 3.0,
    addBacks: [
      { what: "costs of the abandoned US launch", amount: 1.5 },
      {
        what: "development costs moved to the balance sheet",
        amount: 0.8,
        no: "it is normal yearly work on the product",
      },
    ],
    debtLike: [{ what: "customer prepayments refundable on request", amount: 1.9 }],
    top: { customer: "Bergset Entreprenor", share: 8, group: "the Bergset group", groupShare: 13 },
    churn: { logo: 11, revenue: 6 },
    staff: 148,
    contractors: 37,
    firstBid: [150, 170],
    bidDay: "2025-10-17",
    stop: "closed",
    committee: {
      conditions: [
        {
          text: "a right to block any sale below twice our entry price in the first three years",
          met: "2026-01-16",
        },
        { text: "the founder to work full time for at least four years", met: "2026-01-16" },
      ],
      against: ingrid,
      because: "growth in Germany comes from one reseller",
      walk: 180,
    },
    terms: {
      letter: 172,
      drafted: { cap: 5, peg: 0.6 },
      signed: { price: 168, cap: 8, peg: 0.4, escrow: 2 },
      closing: { price: 168, because: "the price was fixed and nothing was adjusted" },
      signedOn: "2026-01-16",
      closedOn: "2026-02-13",
      stake: "24%",
      dilutedStake: "21.5%",
    },
    changeOfControl: ["the hosting agreement with its cloud provider"],
    experts: [
      {
        name: "Hedda Lunde",
        was: "operations director at a Norwegian builder until 2025",
        says: [
          "site managers like Oaklume but head offices find its reports weak",
          "the reseller Baukern brings in more than half of the new German customers",
        ],
      },
    ],
    references: [
      {
        customer: "Bergset Entreprenor",
        picked: "management",
        score: 8,
        says: ["saves a day a week per site"],
      },
      {
        customer: "Hoch und Sohn",
        picked: "us",
        score: 6,
        says: [
          "bought it because of the reseller, not the product",
          "would look at rivals at renewal in 2027",
        ],
      },
    ],
    promises: [
      {
        what: "the opening of the Warsaw office",
        by: "2026-05-31",
        made: "presentation",
        outcome: "happened on 18 May 2026",
        kept: true,
        on: "2026-05-20",
      },
      {
        what: "the French version of the product",
        by: "2026-08-31",
        made: "presentation",
        outcome: "is now planned for February 2027, after two engineers left",
        kept: false,
        on: "2026-09-02",
      },
    ],
  },
  {
    id: "slate",
    code: "Project Slate",
    real: "Fennimore Cold Chain",
    domain: "fennimore.example",
    what: "an operator of refrigerated warehouses and trucks",
    where: "Vietnam",
    start: "2025-07-14",
    lead: ingrid,
    second: devraj,
    analyst: tomasz,
    bank: "Ashgrove & Lyle",
    banker: ashgrove("Philippa Renn", "executive director, Ashgrove & Lyle"),
    founder: "Tran Quoc Viet",
    cfo: "Le Thi Hanh",
    why: "its present owner, a family group, is selling what is not core",
    revenue: [48.1, 52.7],
    ltm: 54.0,
    reported: 9.8,
    bankEbitda: 12.2,
    bankDebt: 31.5,
    addBacks: [
      { what: "fire at the Long An warehouse", amount: 1.4 },
      {
        what: "head office charges from the family group",
        amount: 1.0,
        no: "most of the services will have to be bought elsewhere after the sale",
      },
    ],
    debtLike: [
      { what: "overdue land lease payments", amount: 0.9 },
      { what: "staff leave not provided for", amount: 0.4 },
    ],
    top: {
      customer: "Saigon Fresh Mart",
      share: 19,
      group: "the Hoang Long retail group",
      groupShare: 34,
    },
    churn: { logo: 2, revenue: 3 },
    staff: 860,
    contractors: 410,
    firstBid: [95, 110],
    bidDay: "2025-08-22",
    movedTo: { day: "2025-10-10", why: "the land titles were not in the data room yet" },
    stop: "closed",
    committee: {
      conditions: [
        { text: "clean land use rights for the Binh Duong site", met: "2025-11-07" },
        { text: "insurance for all five warehouses at replacement value", met: null },
      ],
      against: yasmin,
      because: "the margin depends on electricity prices nobody can hedge there",
      walk: 108,
    },
    terms: {
      letter: 104,
      drafted: { cap: 9, peg: 3.2 },
      signed: { price: 101, cap: 15, peg: 3.9, escrow: 6 },
      closing: { price: 102.6, because: "cash at closing was US$1.6m above the estimate" },
      signedOn: "2025-11-07",
      closedOn: "2025-12-18",
      stake: "100%",
      dilutedStake: "92.5%",
    },
    changeOfControl: [
      "the Hoang Long framework agreement",
      "the land lease in Binh Duong",
      "the truck financing with its local bank",
    ],
    experts: [
      {
        name: "Nguyen Bao Chau",
        was: "logistics manager at a Vietnamese retailer until 2024",
        says: [
          "two new cold stores near Ho Chi Minh City will add a fifth to supply in 2026",
          "Fennimore is known for the fewest temperature failures",
        ],
      },
    ],
    references: [
      {
        customer: "Saigon Fresh Mart",
        picked: "management",
        score: 9,
        says: ["has never lost a load"],
      },
      {
        customer: "Delta Seafood Export",
        picked: "us",
        score: 7,
        says: ["pays 8% more than for the alternative and thinks it is worth it"],
      },
    ],
    promises: [
      {
        what: "solar panels on the Long An roof",
        by: "2026-04-30",
        made: "presentation",
        outcome: "started working on 22 April 2026",
        kept: true,
        on: "2026-04-24",
      },
      {
        what: "a second customer above 10% of revenue",
        by: "2026-10-31",
        made: "founder mail",
        outcome: "was not reached; the second largest is at 7%",
        kept: false,
        on: "2026-11-04",
      },
    ],
  },
  {
    id: "ember",
    code: "Project Ember",
    real: "Brasswick Foods",
    domain: "brasswick.example",
    what: "a maker of sauces and condiments",
    where: "the United Kingdom",
    start: "2025-11-03",
    lead: ingrid,
    second: devraj,
    analyst: clara,
    bank: "Corvane Partners",
    banker: corvane("Rosalind Achebe", "managing director, Corvane Partners"),
    founder: "Hugh Brasswick",
    cfo: "Imogen Tate",
    why: "the third generation does not want to run it",
    revenue: [88.0, 91.3],
    ltm: 92.8,
    reported: 12.4,
    bankEbitda: 15.9,
    bankDebt: 18.7,
    addBacks: [
      { what: "recall of the mustard range in 2024", amount: 1.9 },
      {
        what: "price rises agreed with supermarkets but not yet charged",
        amount: 1.6,
        no: "two of the four supermarkets have since asked to renegotiate",
      },
    ],
    debtLike: [{ what: "a shortfall in the old pension scheme", amount: 6.2 }],
    top: {
      customer: "Marlowe Stores",
      share: 22,
      group: "the Marlowe group with its discount chain",
      groupShare: 31,
    },
    churn: { logo: 1, revenue: 2 },
    staff: 540,
    contractors: 85,
    firstBid: [120, 135],
    bidDay: "2025-12-12",
    movedTo: { day: "2026-02-20", why: "the family asked for more time after a bereavement" },
    stop: "outbid",
    outbid: { by: "Harrand Holdings", at: 151, ours: 138, walk: 140 },
    committee: {
      conditions: [{ text: "the pension shortfall to be taken off the price in full", met: null }],
      against: kofi,
      because: "supermarkets are pushing their own brands and the volumes are already falling",
      walk: 140,
    },
    changeOfControl: ["the Marlowe supply agreement"],
    experts: [
      {
        name: "Gareth Pym",
        was: "category buyer at a British supermarket until 2025",
        says: [
          "own-label sauces will take another five points of share by 2028",
          "Brasswick is the last brand supermarkets would drop",
        ],
      },
    ],
    references: [
      {
        customer: "Marlowe Stores",
        picked: "management",
        score: 8,
        says: ["delivers on time 98% of the time"],
      },
      {
        customer: "Pikestaff Catering",
        picked: "us",
        score: 8,
        says: ["cannot find the same mustard anywhere else"],
      },
    ],
  },
  {
    id: "cobalt",
    code: "Project Cobalt",
    real: "Tallowmere Ledger",
    domain: "tallowmere.example",
    what: "a provider of bookkeeping software for small shops",
    where: "Indonesia and the Philippines",
    start: "2025-07-28",
    lead: yasmin,
    second: kofi,
    analyst: lina,
    bank: "Tessellate Advisory",
    banker: tessellate("Ravi Bhandari", "director, Tessellate Advisory"),
    founder: "Adisti Wulandari",
    cfo: "Marco Villareal",
    why: "it wants to add lending to its product",
    revenue: [5.1, 8.8],
    ltm: 10.6,
    reported: -6.9,
    bankEbitda: -4.2,
    bankDebt: 0.5,
    addBacks: [
      {
        what: "free months given to new shops",
        amount: 2.7,
        no: "they are how the company wins customers and will go on",
      },
    ],
    debtLike: [{ what: "a founder loan repayable on a sale", amount: 1.1 }],
    top: { customer: "Warung Kita", share: 6, group: "the Kita franchise", groupShare: 18 },
    churn: { logo: 4, revenue: 3 },
    staff: 210,
    contractors: 95,
    firstBid: [70, 85],
    bidDay: "2025-09-05",
    stop: "committee",
    passed: {
      real: [
        "the 4% loss of shops is a monthly figure, not a yearly one as the bank had it, which is nearly 39% a year",
        "the committee did not want to own a lender without a licence",
      ],
      told: "the round was too early for our fund",
      on: "2025-10-29",
    },
    committee: {
      conditions: [],
      against: yasmin,
      because: "she thought the churn would halve once lending ties shops in",
      walk: 78,
    },
    experts: [
      {
        name: "Bayu Santoso",
        was: "head of partnerships at an Indonesian wallet company until 2025",
        says: [
          "small shops change apps for a free month",
          "a lending licence takes about 18 months to get",
        ],
      },
    ],
    references: [
      {
        customer: "Warung Kita",
        picked: "management",
        score: 7,
        says: ["uses it only for tax time"],
      },
    ],
  },
  {
    id: "marlin",
    code: "Project Marlin",
    real: "Ledgerfen",
    domain: "ledgerfen.example",
    what: "a bookkeeping and lending app for small shops",
    where: "Indonesia and the Philippines",
    start: "2026-09-14",
    lead: yasmin,
    second: kofi,
    analyst: lina,
    bank: "Oldmoor & Co",
    banker: oldmoor("Celeste Aubin", "partner, Oldmoor & Co"),
    founder: "Adisti Wulandari",
    cfo: "Jonah Reyes",
    why: "it now has a lending licence and wants to grow its loan book",
    revenue: [12.9, 19.7],
    ltm: 23.8,
    reported: -2.1,
    bankEbitda: 0.9,
    bankDebt: 7.5,
    addBacks: [
      { what: "one-off cost of the licence", amount: 1.1 },
      {
        what: "free months given to new shops",
        amount: 1.9,
        no: "we refused the same add-back last time",
      },
    ],
    debtLike: [{ what: "loans funded by a local bank with recourse", amount: 5.4 }],
    top: { customer: "Warung Kita", share: 5, group: "the Kita franchise", groupShare: 12 },
    churn: { logo: 21, revenue: 14 },
    staff: 265,
    contractors: 60,
    firstBid: [130, 155],
    bidDay: "2026-10-23",
    stop: "live",
  },
  {
    id: "linnet",
    code: "Project Linnet",
    real: "Pellowick Robotics",
    domain: "pellowick.example",
    what: "a builder of robots that inspect tunnels and pipes",
    where: "Japan and South Korea",
    start: "2026-07-06",
    lead: ingrid,
    second: devraj,
    analyst: tomasz,
    bank: "Ashgrove & Lyle",
    banker: ashgrove("Philippa Renn", "executive director, Ashgrove & Lyle"),
    founder: "Haruto Senda",
    cfo: "Mina Kwon",
    why: "its first investors have to give money back by the end of 2027",
    revenue: [33.5, 41.9],
    ltm: 45.6,
    reported: 7.2,
    bankEbitda: 9.5,
    bankDebt: 6.1,
    addBacks: [
      { what: "moving to the new Osaka factory", amount: 0.9 },
      {
        what: "profit from an order expected in December",
        amount: 1.4,
        no: "the order is not signed",
      },
    ],
    debtLike: [{ what: "warranty repairs already promised", amount: 1.2 }],
    top: {
      customer: "Kansai Line Railways",
      share: 16,
      group: "the Kansai Line group",
      groupShare: 29,
    },
    churn: { logo: 3, revenue: 5 },
    staff: 310,
    contractors: 42,
    firstBid: [105, 120],
    bidDay: "2026-08-14",
    movedTo: { day: "2026-12-11", why: "the audited half-year accounts are late" },
    stop: "live",
    committee: {
      conditions: [
        {
          text: "proof that the camera patents belong to the company and not to the founder",
          met: null,
        },
        { text: "a second supplier for the main sensor", met: null },
      ],
      against: greta,
      because: "half of the profit comes from repairs that end with the current contracts",
      walk: 118,
      on: "2026-11-12",
    },
    changeOfControl: ["the Kansai Line maintenance contract", "the sensor licence"],
    experts: [
      {
        name: "Oh Se-jin",
        was: "tunnel safety engineer at a Korean road agency until 2025",
        says: [
          "new inspection rules from April 2027 will double the number of checks",
          "the main rival robot is cheaper but breaks down in wet tunnels",
        ],
      },
    ],
    references: [
      {
        customer: "Kansai Line Railways",
        picked: "management",
        score: 9,
        says: ["has ordered six more machines"],
      },
      {
        customer: "Busan Water Works",
        picked: "us",
        score: 4,
        says: [
          "two of its three robots were out of service for a month",
          "was told a spare sensor takes eleven weeks",
        ],
      },
    ],
  },
  {
    id: "tidemarrow",
    code: "Project Falcon",
    real: "Tidemarrow Water",
    domain: "tidemarrow.example",
    what: "an engineer of small water treatment plants",
    where: "Australia",
    start: "2026-03-09",
    lead: devraj,
    second: clara,
    analyst: tomasz,
    bank: "Oldmoor & Co",
    banker: oldmoor("Felix Harcourt", "director, Oldmoor & Co"),
    founder: "Bronwyn Sayer",
    cfo: "Angus Pell",
    why: "its two owners have fallen out",
    revenue: [27.4, 26.1],
    ltm: 25.8,
    reported: 3.3,
    bankEbitda: 4.6,
    bankDebt: 5.2,
    addBacks: [{ what: "legal costs of the dispute between the owners", amount: 1.3 }],
    debtLike: [],
    top: {
      customer: "Coorong Shire Council",
      share: 24,
      group: "councils in South Australia",
      groupShare: 61,
    },
    churn: { logo: 0, revenue: 0 },
    staff: 96,
    contractors: 30,
    firstBid: [28, 34],
    bidDay: "2026-04-10",
    stop: "screen",
    passed: {
      real: [
        "the owners are suing each other over who may sell",
        "revenue has fallen two years in a row",
      ],
      told: "the company is too small for us",
      on: "2026-03-24",
    },
  },
  {
    id: "sable",
    code: "Project Sable",
    real: "Stannerby Aggregates",
    domain: "stannerby.example",
    what: "a quarry and ready-mix concrete business",
    where: "Ireland",
    start: "2026-01-19",
    lead: ingrid,
    second: clara,
    analyst: tomasz,
    bank: "Ashgrove & Lyle",
    banker: ashgrove("Conor Whelan", "director, Ashgrove & Lyle"),
    founder: "Maeve Stannerby",
    cfo: "Declan Roe",
    why: "the owner is moving to farming",
    revenue: [57.2, 63.0],
    ltm: 64.4,
    reported: 11.6,
    bankEbitda: 13.0,
    bankDebt: 14.9,
    addBacks: [{ what: "a new crusher charged as a cost", amount: 1.4 }],
    debtLike: [],
    top: { customer: "Shannon Roadworks", share: 14, group: "the Shannon group", groupShare: 20 },
    churn: { logo: 5, revenue: 4 },
    staff: 280,
    contractors: 55,
    firstBid: [80, 95],
    bidDay: "2026-02-20",
    stop: "screen",
    passed: {
      real: [
        "the largest quarry has permission only until 2029 and the council has said it will not renew it",
      ],
      told: "building materials are outside our focus this year",
      on: "2026-02-03",
    },
  },
  {
    id: "thistle",
    code: "Project Thistle",
    real: "Caldermoor Clinics",
    domain: "caldermoor.example",
    what: "a group of 19 physiotherapy clinics",
    where: "Scotland and northern England",
    start: "2026-04-20",
    lead: ingrid,
    second: devraj,
    analyst: clara,
    bank: "Corvane Partners",
    banker: corvane("Rosalind Achebe", "managing director, Corvane Partners"),
    founder: "Dr Fraser Lomond",
    cfo: "Una Baird",
    why: "it wants a partner to buy other clinics",
    revenue: [18.9, 23.2],
    ltm: 24.7,
    reported: 4.1,
    bankEbitda: 5.6,
    bankDebt: 3.8,
    addBacks: [{ what: "losses of clinics opened in the last year", amount: 1.5 }],
    debtLike: [],
    top: {
      customer: "a national insurer",
      share: 21,
      group: "three insurers together",
      groupShare: 48,
    },
    churn: { logo: 8, revenue: 7 },
    staff: 330,
    contractors: 120,
    firstBid: [48, 55],
    bidDay: "2026-05-22",
    stop: "first bid",
    passed: {
      real: [
        "our bid was not in the top three; the bank said others were above US$62.0m",
        "we did not want to raise it because insurers are cutting what they pay per visit",
      ],
      told: "we could not get to the price the others offer",
      on: "2026-06-02",
    },
  },
];
