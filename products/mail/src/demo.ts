import { randomUUID } from 'node:crypto'
import type { Action, Address, Detail, Draft, Message } from './sdk.ts'
import { safe, plain } from './content.ts'
import { newAccount, type Store, type Local, type Sql } from './store.ts'
const attachment = (name: string, content: string) => ({
  type: 'text/plain',
  name,
  size: Buffer.byteLength(content),
  data: Buffer.from(content).toString('base64'),
})
export async function seed(db: Store, owner: string, sql: Sql, organization: string | null = null) {
  const work = newAccount(owner, 'gmail', 'alex@studiowest.example', undefined, organization),
    home = newAccount(owner, 'outlook', 'alex@outlook.example', undefined, organization)
  work.name = 'Studio West'
  home.name = 'Personal'
  work.collections = ['Projects', 'Finance', 'Team'].map((name) => ({ name, id: name, kind: 'label' }))
  home.collections = [
    { id: 'Travel', name: 'Travel', kind: 'folder' },
    { id: 'cat:Family', name: 'Family', kind: 'category' },
  ]
  for (const a of [work, home]) {
    a.partial = false
    a.synced = Date.now()
    await db.insert(a, sql)
  }
  const rows: [name: string, subject: string, text: string, tag: string][] = [
    [
      'Maya Chen',
      'A few ideas for the studio retreat',
      'Hi Alex,\n\nI found a place on the coast for our September retreat. The main house has enough room for all twelve of us, plus a sunny workshop space overlooking the water.\n\nI put together a first pass at the schedule. Could you take a look before I share it with the rest of the team?\n\nI’d love to leave Friday afternoon open for a walk down to the beach.\n\nThanks,\nMaya',
      'Team',
    ],
    [
      'Jon Bell',
      'Revised brand guidelines',
      'The new typography is in place. I’ve included a few options for the wordmark and a tighter color palette. Which one feels right to you?',
      'Projects',
    ],
    [
      'Northline Rail',
      'Your tickets to Portland',
      'Your booking is confirmed. Your train leaves Seattle on Saturday at 8:30 AM. Please arrive fifteen minutes before departure.',
      '',
    ],
    [
      'Ana Patel',
      'Website launch checklist',
      'We’re almost there! The copy is signed off and the staging site is ready for your final review. Can you check the mobile layout today?',
      'Projects',
    ],
    [
      'Elliot Park',
      'Invoice for July',
      'Hi Alex,\n\nHere is the final breakdown for July. Let me know if you need any changes before I close the books.\n\nElliot',
      'Finance',
    ],
    [
      'Sam Rivera',
      'Dinner on Thursday?',
      'The little place around the corner finally reopened. Shall I book a table for seven?',
      'cat:Family',
    ],
    [
      'Drew Harris',
      'New photos from the shoot',
      'I just finished the selects from Tuesday. I think the wide shots will work beautifully for the home page.',
      'Projects',
    ],
    [
      'Mira Woods',
      'Weekly design notes',
      'This week we’re looking at small details in everyday objects and what they teach us about designing tools.',
      '',
    ],
    [
      'Noah Brooks',
      'Quick question about the brief',
      'Do we want to include print production in the initial scope? Happy to put together an estimate.',
      '',
    ],
    [
      'Rae Silva',
      'Workspace membership renewal',
      'Your annual plan renews next month. All of your account details will stay the same.',
      'Finance',
    ],
    [
      'Kira Ross',
      'Notes from our call',
      'Thanks for making time yesterday. I’ll have a proposal ready by Monday morning.',
      '',
    ],
    [
      'Ada Smith',
      'Book club next month',
      'I have a few ideas for our next pick. Let’s catch up over the weekend.',
      '',
    ],
    ['Sam Rivera', 'Our weekend itinerary', 'Leaving this here so we can find it later.', 'Travel'],
    ['Studio West', 'Welcome to the studio', 'Here is a quick introduction to the new team.', 'Team'],
    ['Leo Adams', 'Old version', 'Keeping the updated version instead.', ''],
    ['Flyer Club', 'Special offer', 'Seasonal discounts this weekend.', ''],
  ]
  const minutes = [4, 17, 34, 61, 93, 159, 220, 344, 1280, 1560, 2050, 2900, 3000, 3110, 3200, 3310]
  for (const [i, [name, subject, text, tag]] of rows.entries()) {
    const a = [2, 5, 7, 11, 12, 15].includes(i) ? home : work
    const files =
      i === 0
        ? [
            attachment(
              'Retreat itinerary.txt',
              'Thursday · Arrive at 4 PM\nFriday · Workshop at 10 AM, beach walk at 3 PM\nSaturday · Brunch and departures',
            ),
          ]
        : i === 4
          ? [attachment('July invoice.txt', 'Studio West — July\nDesign services: $2,500')]
          : []
    const m: Detail = {
      accountId: a.id,
      id: randomUUID(),
      thread: randomUUID(),
      from: { name, email: name.toLowerCase().replace(' ', '.') + '@example.org' },
      to: [{ email: a.email }],
      cc: [],
      bcc: [],
      replyTo: [],
      text,
      subject,
      preview: text.replace(/\n/g, ' '),
      folder: i === 12 ? 'other' : i === 13 ? 'archive' : i === 14 ? 'trash' : i === 15 ? 'junk' : 'inbox',
      tags: tag ? [tag] : [],
      unread: [1, 2, 4, 6, 9].includes(i),
      starred: [0, 4, 8].includes(i),
      date: Date.now() - (minutes[i] ?? 0) * 60000,
      files,
      hasFiles: !!files.length,
      html: '',
      revision: randomUUID(),
    }
    await db.put(a, m, sql)
    if (i === 0) {
      const asked: Detail = {
        ...m,
        id: randomUUID(),
        date: m.date - 86400000,
        from: { email: work.email, name: 'Alex Morgan' },
        to: [m.from],
        folder: 'sent',
        starred: false,
        text: 'Can we find a quiet place for the whole team this September?',
        preview: 'Can we find a quiet place for the whole team this September?',
        files: [],
        hasFiles: false,
      }
      await db.put(a, asked, sql)
    }
  }
}
const address = (email: string): Address => ({ email })
export function demoDraft(a: Local, d: Draft, parent?: Detail, prior?: Detail): Detail {
  const id = d.draftId ?? randomUUID()
  return {
    accountId: a.id,
    id,
    thread: (prior ?? d.copyOf ?? (d.kind.startsWith('reply') ? parent : undefined))?.thread ?? id,
    revision: randomUUID(),
    date: Date.now(),
    from: address(d.from),
    to: d.to.map(address),
    cc: d.cc.map(address),
    bcc: d.bcc.map(address),
    subject: d.subject,
    replyTo: [],
    preview: d.text.slice(0, 250),
    folder: 'drafts',
    starred: false,
    unread: false,
    tags: [],
    hasFiles: !!d.files.length,
    draftId: id,
    files: d.files,
    html: safe(d.html ?? ''),
    text: d.text || plain(d.html ?? ''),
  }
}
export function demoUpdate(m: Detail, x: Action): Message {
  if (x.type === 'read') m.unread = !x.value
  if (x.type === 'star') m.starred = x.value
  if (x.type === 'archive' || x.type === 'trash') m.folder = x.type
  if (x.type === 'restore') m.folder = 'inbox'
  if (x.type === 'tag') m.tags = x.value ? [...new Set([...m.tags, x.id])] : m.tags.filter((t) => t !== x.id)
  if (x.type === 'move') {
    m.folder = 'other'
    m.tags = [...m.tags.filter((t) => t.startsWith('cat:')), x.id]
  }
  return m
}
