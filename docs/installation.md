# Install Miso Agent Stack

The [setup program](../apps/demo/SETUP.md) does all of this on one computer, or connects products on servers. By hand it goes
like this.

## Start with one product

1. Start [Agent Access](../products/access/docs/self-hosting.md) and the product you
   want. All products use the same Agent Access.
2. Connect Kit and the product to it. Each gets its own secret, in its own file. Leave out `--url` to be asked.

   ```sh
   agent-access connect kit --url https://kit.example.com --out kit.env
   agent-access connect tables --url https://tables.example.com --out tables.env
   ```

3. Say who may use the product through Kit, here or on the page **Products** of Agent Access. It works at once.

   ```sh
   agent-access permit tables --to "Acme" --scopes read,write
   ```

4. Add `KIT_ORIGIN=https://kit.example.com` to `kit.env`. [.env.example](../.env.example) has the optional settings.
5. Start Kit with `docker compose up -d --build`, or with the Node version in `.node-version`: `pnpm install
   --frozen-lockfile`, then `node --env-file=kit.env src/main.ts`. It listens on port 4600 of this computer. Put a proxy
   with HTTPS in front, which passes on the headers `Authorization` and `WWW-Authenticate`.
   Give it 60 seconds to stop, as `compose.yaml` does. It finishes the calls under way and then reports them to
   Agent Access. Docker by itself waits only ten: `docker run --stop-timeout 60`.
6. Check that `/healthz` answers, and that `POST /mcp` without a token gives 401.

Keep the MCP addresses of the products private if agents should only come in through Kit.

## Connect the chat apps

Enter `https://kit.example.com/mcp` as a remote connector. For a local plugin of Claude or Codex, run
`pnpm plugins https://kit.example.com/mcp` and add the marketplace in `dist/agent-kit`. It holds the address and a
skill, and no secret.

At sign-in people choose the organization, and what the app may use. All current and future work products are ticked
unless they choose single ones. Personal products such as Memory are never part of that, and are ticked one by one.
Each app has its own connection, which people end under **Your agents**. To change what one may use, connect it again.

`kit_home` finds work and opens it. An app that can show panels has it beside the chat, and any other can still use the
tools.

## Add or withdraw a product

Connect it and permit it as above. Nothing changes in Kit, and nothing restarts. Whoever allowed future products has it
the next time their app reads the list of tools. To withdraw it:

```sh
agent-access permit tables --to "Acme" --scopes none
```

A permit is the most that agents may do. The product still checks what each person may see and change. A product keeps its data when it is withdrawn.

- **Publishing with Sites** needs the scope `publish` in the permit, and each person has to tick it when they connect.
- **Memory** is personal: private to one person in one organization, and never part of shared search.
- **Harness** uses Kit like any other app. Set its `KIT_MCP` to the address of Kit, and connect it once under Products.
- **Your own product** works like the others: see the [product contract](product-contract.md).

## Links between products

Set `KIT_REFERENCE_KEYS` to the output of `openssl rand -hex 32`. Then an agent can keep a link to a deal on a task:
`kit_reference` with `{"tool":"kanban_task","locator":{"project":"WORK","task":"WORK-1"}}` gives an opaque text, and
`kit_resolve` opens it. The product asks again whether the person may see it. Whoever may not learns nothing, not even
what it pointed at.

To change the key, put the new one first and keep up to three old ones after it, separated by commas. Links that were
made with a key end when it is removed. Back the keys up apart from the data.

## See what agents do

The page **Agent actions** of Agent Access shows admins who did what: the person, their app, the product, the action and
how it ended. It covers all products, also when an agent reaches one without Kit, and keeps 90 days. It never holds
what somebody wrote. For a personal product it says only that something happened.

Kit also writes one line of JSON for each call, for operators. `trace` is the same in Kit, Agent Access and the product.

| `outcome` | Meaning |
| --- | --- |
| `ok` | Done |
| `refused` | The product said no, for example because the revision was old |
| `denied` | Not allowed, or no such tool |
| `failed` | It did not work, and nothing was changed |
| `unconfirmed` | No clear answer to a change. Look at the current state before you try it again |

A line with `look` names a product that did not answer in five seconds while Kit made a list. Its tools stay in the
chats that had them. The reason `no contract` means that the product is too old for this Kit.

Kit finishes the calls under way when it is told to stop, for up to 55 seconds. It holds nothing that matters after a
restart, so several can run behind one address. One organization can have 64 calls at the same time, or
`KIT_MAX_IN_FLIGHT`.

## Upgrade

Back up Agent Access and the products. Upgrade Agent Access first, then Kit, then the products one at a time. Keep the
keys of `KIT_REFERENCE_KEYS`. Kit stores nothing, so to go back you start the earlier version with the same settings.

**From before 0.1.0.** Agent Access 0.3 keeps products and permissions itself. Kit and Agent Access do not start while an
old setting is there, and say which.

1. Note the grants in `KIT_POLICY` of Agent Access. Remove it, and start Agent Access 0.3.
2. Say what is the gateway and what is personal: `agent-access update "Miso Agent Stack" --kind gateway`, and
   `agent-access update Memory --kind personal`.
3. Run `agent-access list`. If a handle is not the one in the names of your tools, set it with `--handle`.
4. Run `agent-access permit` for each grant.
5. Remove all `*_MCP`, `KIT_SITES_PUBLISH` and `KIT_TIMELINE_*` from Kit, and start the new one. Connections stay as
   they are.
