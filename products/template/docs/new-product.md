# From the template to a product

You start with a small product that works: people and agents write notes, share them and undo changes. Replace one part at a
time and keep `pnpm check` passing. Delete this file with the first release.
<!-- <only-template> -->

First make it: `pnpm new invoices --title "Invoices" --port 4630`. The name is one word of lowercase letters: Kit puts
it in front of every tool, as in `invoices_read_invoice`. Add `--item` if one of them is not called like the name without its
last s. Commit before you go on. Ports that are taken: 4100 Office, 4400 Whiteboard, 4500 Tables, 4600 Kit, 4610 Kanban, 4620 CRM,
4710 Harness, 4800 Video, 8787 Sites, 8788 Access.
<!-- </only-template> -->

## 1. Decide, before you write

Write the answers into the first lines of `README.md`, in the words of the people who use it.

1. **What is the item?** The thing that somebody opens, shares and links to: a board, an invoice, a video. There is one kind.
   What only makes sense inside it, such as a line of an invoice, is part of its content.
2. **What belongs to the organization, and what to one person?** Shared work stays when somebody leaves, so items belong to the
   organization. This is what the template does. If everything is personal, like memories, connect the product with
   `--kind personal`, remove sharing, and take `home` and `reference` out of the tools: Kit never shows it beside shared work.
3. **What is a revision?** Everything that has to change and be undone together. If two people often work on different parts at
   the same time, let the actions name parts, not the whole text. Only what cannot conflict goes without a revision.
4. **Which actions?** At most about ten for a start, named verb and item, by what somebody wants: `send_invoice`, and not
   `update_status`. A model reads all of them each time. Decide which one opens the panel.
5. **Who may do what?** The least role for each: viewer, commenter, editor or owner. What only a person may do, such as
   sharing or paying, gets no action. It goes into `src/sharing.ts` or a file like it, with an address below `/api` in `src/server.ts`.
6. **What if the answer gets lost?** An edit names a revision. Something that adds takes a `changeId`. Work that takes longer than
   20 seconds becomes a job (`Jobs` of `@miso-agent-stack/database/effect`): one action starts it, another looks it up, and `retry` says
   `"job"`.

## 2. Write it, in this order

| Step | Where | What tells you that it is right |
| --- | --- | --- |
| The content, its limits, and how it is refused | `src/model.ts` | types |
| What can be calculated without asking anybody | `src/rules.ts` | types, and the tests that use it |
| The tables | The first step in `src/schema.ts`. Until the first release you may change it: empty the list in `tests/released/steps.json` and run `pnpm test:update` | `tests/schema.test.ts` |
| Reading and saving | `src/store.ts` | the compiler asks for a role in `tests/store.test.ts` |
| Who may do what, and one change at a time | `reads` and `changes` in `src/store.ts` | `tests/store.test.ts` |
| Undo and history | the random test in `tests/store.test.ts`: change its steps to yours, before you write the actions | it finds the order that loses something |
| The actions | `src/actions.ts`, as `A new action` in `AGENTS.md` says | the compiler asks for an example in `tests/actions.test.ts` |
| What the server tells every model | `instructions` in `src/mcp.ts`, two or three sentences | your judgment |
| The page | what happens next in `public/state.ts`, then `public/index.html` and `public/page.ts` | `tests/state.test.ts`, `tests/browser/page.test.ts` |
| The panel | `public/panel.js`: show the item, and offer the one or two changes that people make most | `tests/browser/panel.test.ts` |
| What makes it good, as a number | `evals/search.ts`: ask one question of your users that code can answer, then `pnpm bench --save` | the weak groups that it names |
| The proof with Kit | the calls in `pilot/kit.mjs` | `pnpm test:kit` |

Delete what your product does not need, with its tests. Until the first release you may also
delete `tests/released/contract.json` and write it again.

## 3. Connect it

1. In the folder `products/access`, with the server running, `pnpm agent-access connect` asks for the name, address and handle.
   Put the three settings into `.env` in place of `OWNER_KEY`.
2. `pnpm agent-access permit "<name>" --to "<organization>" --scopes read,write` lets an organization use it through Kit. Kit
   itself needs no change.
3. Connect an agent to Kit again, or let it list its tools again. They begin with your handle.
4. In Agent Access, **Agent actions** shows what agents did, each call once.

## 4. What no check sees

- **Descriptions.** A model chooses by them. Say what the action does and when to take it, in one or two sentences. Try it: give an
  agent a task without naming a tool, and see what it calls.
- **The least role and the scope.** The tests prove that the role you wrote is enforced, not that it is the right one.
- **Items in reports, links and logs are ids.** A new field of a report must never hold what somebody wrote.
- **Text of others.** If you render HTML, Markdown or files, treat them as hostile, and test it with a script in them.
- **Requests to other servers.** The template makes none. If yours does, allow named hosts only, and set a time limit.
- **Size.** Everything that is listed or saved needs a limit: 30 items, 100 revisions and 20,000 letters here.

## 5. Before the first release

- [ ] `README.md` says what it is for, who uses it, and names every action.
- [ ] Nothing is left that only made sense for the example.
- [ ] `pnpm check`, `pnpm test:browser` and `pnpm test:kit` pass.
- [ ] `pnpm try` has test data like that of your users, and you looked at a picture of the page and the panel.
- [ ] Two people of one organization and one of another tried it with Agent Access, and one of them lost access while it was open.
- [ ] `docker compose up` works with an empty volume, and again with the same one.
- [ ] `pnpm check` ends within a minute and a half. If not, delete tests that find what others find faster.
- [ ] `tests/released` holds what you release. From now on its steps and tools stay.
- [ ] `version` in `package.json` is a plain number, and the name of the product is under `options` in `.github/workflows/release.yml`.
      Then the workflow "Release" can make the release `notes-v…` with the package.
- [ ] The product is in the documentation.

Write a test for each fault that somebody would notice, not for each function. The template has the kinds that every product
needs: each action, who may do what, two changes at once, and one way through the page.
