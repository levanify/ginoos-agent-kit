# Notes

Notes that belong to an organization. People write them on a page and share them, and agents work on the same notes over
MCP and HTTP. Every change is a new revision, so nothing is lost and everything can be undone.

<!-- <only-template> -->
**This repository is the template for a new product of [Agent Kit](https://github.com/levanify/agent-kit).** On GitHub
choose **Use this template**, or clone it. Then:

```sh
pnpm install
pnpm new invoices --title "Invoices" --port 4630
pnpm check
```

This renames everything and removes what only the template needs. [docs/new-product.md](docs/new-product.md) leads from there
to the first release.
<!-- </only-template> -->

## Start

You need the Node version in `.node-version`, and pnpm: `npm install --global pnpm@10.11.1`.

```sh
pnpm install
cp .env.example .env    # set OWNER_KEY to a long random text
pnpm dev                # http://localhost:4700
```

Or in a container: `docker compose up`. Everything is in the folder `data/notes`, in a small Postgres that runs inside the server.
Only one server can use a folder. For more than one, or for backups while it runs, set `DATABASE_URL` to a Postgres server. To
back up the folder, stop the server and copy it.

## With other people, and in Agent Kit

[Agent Access](https://github.com/levanify/agent-access-sdk) knows the people, the organizations and the agents:

```sh
agent-access connect --name Notes --url https://notes.example.com --handle notes --out .env
agent-access permit Notes --to "Acme" --scopes read,write
```

Put the settings into `.env` in place of `OWNER_KEY`. Then the tools are in [Agent Kit](https://github.com/levanify/agent-kit)
as `notes_…`. An agent can also connect to `/mcp` itself.

## For agents and programs

| Tool | HTTP, below `/v1` | |
| --- | --- | --- |
| `list_notes` | `GET /notes?text=` | Find notes by title, 30 at once. `after=` the `next` of the answer gives more |
| `create_note` | `POST /notes` | Start one |
| `read_note` | `GET /notes/:note` | Read it, and open the panel |
| `edit_note` | `POST /notes/:note/edits` | Replace the title or the text of a revision |
| `add_to_note` | `POST /notes/:note/additions` | Add text at the end |
| `note_history` | `GET /notes/:note/history` | Who changed what, and when |
| `restore_note` | `POST /notes/:note/restore` | Save an earlier revision as the newest |

`/v1/openapi.json` describes the inputs. An edit names the `revision` that it was made for, and is refused with
`changed_since` if there is a newer one. Something that adds takes a `changeId`: send the same call with the same one again
after a lost answer, and it happens once.

Development: [AGENTS.md](AGENTS.md). Licence: Apache-2.0.
