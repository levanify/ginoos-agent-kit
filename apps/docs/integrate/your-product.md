# Build your own product

Any server that exposes MCP tools can plug into Miso Agent Stack. It automatically gets the same single sign-in, admin permits, and audit logging as Tables or CRM—with zero changes to Kit itself.

## Start from the template

[The template](https://github.com/levanify/miso-agent-stack/tree/main/products/template) is a small working product complete with sign-in, sharing, MCP tools, an HTTP API, an interactive panel, tests, and the automated checks agents need to work on it independently. It makes your product in a folder beside it:

```sh
git clone --depth 1 https://github.com/levanify/miso-agent-stack.git
cd miso-agent-stack/products/template
pnpm install
pnpm new invoices --title "Invoices" --port 4630
```

Then hand it off to your coding agent:

```txt
This is a new product for Miso Agent Stack. It keeps our invoices.
It is in products/invoices. Read AGENTS.md and docs/new-product.md there first.
Ask me what an invoice needs to have.
```

You describe each action once, and the template makes the MCP tool, the HTTP address, and the OpenAPI document from it. Data is in Postgres, built in or on a server. Like our own products, the template is written with [Effect](https://effect.website). [Effect in Miso Agent Stack](https://github.com/levanify/miso-agent-stack/blob/main/docs/effect.md) shows the patterns, each with a small example.

Prefer to build it by hand? Follow [From the template to a product](https://github.com/levanify/miso-agent-stack/blob/main/products/template/docs/new-product.md).

## Connect it to Access and Kit

From the folder of Access, `products/access`, register the product's URL and grant a permit:

```sh
pnpm agent-access connect --name Invoices --url https://invoices.example.com \
  --handle invoices --scopes read,write --out invoices.env
pnpm agent-access permit invoices --to "Acme" --scopes read,write
```

Start your product with `invoices.env`. The **handle** prefixes its tool names in Kit—for example, `create_invoice` becomes `invoices_create_invoice`. Anyone who approved "all current and future work products" gets access immediately.

## Adapting an existing service

To bring an existing service into Miso Agent Stack:

1. Authenticate people and agents through Access using [`@agent-access/client`](https://github.com/levanify/miso-agent-stack/blob/main/products/access/docs/connect.md). [Install `effect` beside it](./your-app#install-the-client).
2. Declare the scope each tool requires (such as read-only vs. write) using the types in [`@miso-agent-stack/product`](https://github.com/levanify/miso-agent-stack/blob/main/docs/product-contract.md#connect-a-product-of-your-own).
3. Add contract checks that fail if a tool schema change would break existing callers.
4. Report agent actions to Access so administrators have a complete audit trail.

If your product needs a database, [`@miso-agent-stack/database`](https://github.com/levanify/miso-agent-stack/blob/main/docs/database.md) gives it what ours use: Postgres built in or on a server with the same SQL, migrations that run once, and large files in the database or in a bucket.

Neither `@miso-agent-stack/product` nor `@miso-agent-stack/database` is on npm. Take `agent-kit-product-….tgz` and `agent-kit-database-….tgz` from the [release of Kit](%kit-release%). Up to Kit 0.3.2 the packages in these files are called `@agent-kit/product` and `@agent-kit/database`. You can use both without Effect. Only their entries that end in `/effect`, or go on after it, need `effect` beside them, in exactly the version 4.2.3, and `@miso-agent-stack/product/effect/node` also `@effect/platform-node` in the same version.

Read the [product contract](https://github.com/levanify/miso-agent-stack/blob/main/docs/product-contract.md) for the full specification. [Agent Video](https://github.com/levanify/miso-agent-stack/tree/main/products/video) is the smallest complete reference implementation.
