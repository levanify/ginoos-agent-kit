import { strict as assert } from "node:assert";
import { existsSync } from "node:fs";
import test, { after } from "node:test";
import { Effect, Exit, Scope } from "effect";
import { chromium, type Page } from "playwright";
import { expect } from "playwright/test";
import { listen } from "../src/http.ts";
import { createMail, type Overview } from "../src/sdk.ts";
import { client, input, origin, must, setup, store } from "./helpers.ts";
import { appFor, Service } from "./promised.ts";
const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const label = (p: Page, name: string) => p.getByLabel(name, { exact: true });
/** The SDK as the page uses it, with the page's own session. */
async function owner(p: Page) {
  const [cookie] = await p.context().cookies();
  const api = createMail({
    baseUrl: new URL(p.url()).origin,
    fetch: (url, init) =>
      fetch(url, {
        ...init,
        headers: { ...init?.headers, cookie: "mailBrowser=" + must(cookie).value },
      }),
  });
  const account = must((await api.overview()).accounts[0]);
  return { ...api, account, box: api.account(account.id) };
}
const installed =
  process.env.CHROMIUM ?? (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);
// One browser for the whole file, and before anything else: without one, the file fails here and at once.
const browser = await chromium.launch({
  timeout: 20000,
  ...(installed && { executablePath: installed }),
});
after(() => browser.close());
async function fixture(width: number, fn: (page: Page) => Promise<void>) {
  const db = await store();
  const app = await appFor(new Service(db, { origin, clients: {} }));
  const server = Scope.makeUnsafe();
  const port = await Effect.runPromise(
    Scope.provide(listen({ port: 0, host: "127.0.0.1" }, app.answer), server),
  );
  const base = "http://127.0.0.1:" + port;
  const context = await browser.newContext({ viewport: { width, height: 860 } });
  try {
    const errors: string[] = [],
      p = await context.newPage();
    p.setDefaultTimeout(4500);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("request", (r) => {
      if (!r.url().startsWith(base) && !r.url().startsWith("blob:")) errors.push(r.url());
    });
    p.on("dialog", async (d) => {
      if (d.type() !== "alert") return;
      errors.push("alert " + d.message());
      await d.dismiss();
    });
    await p.goto(base);
    // The opened message proves that the first list is on the page and that its keys work.
    await p.locator(".paper").waitFor({ state: "attached" });
    await fn(p);
    assert.deepEqual(errors, []);
    assert.equal(await p.evaluate(() => document.body.scrollWidth), width);
  } finally {
    await context.close();
    await Effect.runPromise(Scope.close(server, Exit.void));
  }
}
test("desktop reply, attachments, autosave, reopen, review, send and search Sent", async () => {
  await fixture(1360, async (p) => {
    await button(p, "Reply").click();
    await expect(label(p, "To")).toHaveValue("maya.chen@example.org");
    await label(p, "Message body").fill("Friday works. See you there!");
    await label(p, "Attach files").setInputFiles({
      name: "proposal.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("Agenda"),
    });
    await p.getByText("Saved in demo", { exact: true }).waitFor();
    await button(p, "Close composer").click();
    await p.locator("nav button").filter({ hasText: "Drafts" }).click();
    await button(p, "Edit draft").click();
    await expect(label(p, "Message body")).toContainText(/Friday works/);
    await button(p, "Review").click();
    await p
      .locator(".review")
      .getByText(/proposal.txt/)
      .waitFor();
    await button(p, "Send now").click();
    await p.getByText("Sent to demo Sent folder", { exact: true }).waitFor();
    await button(p, "Sent").click();
    await expect(p.locator(".letter")).toContainText("Friday works");
    await expect(p.locator(".subject").filter({ hasText: "Re: A few" })).toHaveCount(1);
    const download = p.waitForEvent("download");
    await p.locator(".attachments button").first().click();
    assert.equal((await download).suggestedFilename(), "proposal.txt");
    await label(p, "Search mail").fill("Friday works");
    await label(p, "Search mail").press("Enter");
    await p.getByRole("heading", { name: "Search results" }).waitFor();
    await expect(p.locator(".row")).toHaveCount(1);
  });
});
test("mobile switches accounts, composes with Cc and Bcc and discards safely", async () => {
  await fixture(390, async (p) => {
    await button(p, "Navigation").click();
    await button(p, "Personal").click();
    await p.locator(".hit").filter({ hasText: "Dinner" }).click();
    await p
      .locator(".context")
      .getByText(/alex@outlook.example/)
      .waitFor();
    await button(p, "Forward").click();
    await expect(label(p, "Message body")).toContainText(/Forwarded message/);
    await expect(label(p, "From")).toHaveValue(/outlook.example/);
    await label(p, "To").fill("forward@example.com");
    await button(p, "Cc / Bcc").click();
    await label(p, "Bcc").fill("blind@example.com");
    await label(p, "Cc").fill("other@example.com");
    await button(p, "Review").click();
    await p.locator(".review").getByText("blind@example.com").waitFor();
    await button(p, "Edit").click();
    p.once("dialog", (d) => d.accept());
    await button(p, "Discard draft").click();
    await button(p, "Back to list").click();
    await p.getByText("Draft discarded", { exact: true }).waitFor();
  });
});
test("keyboard triage, labels, bulk updates and filtered searching", async () => {
  await fixture(1180, async (p) => {
    await p.keyboard.press("j");
    await p.locator(".reader h2").filter({ hasText: "Revised brand" }).waitFor();
    await button(p, "Mark read").click();
    await button(p, "Mark unread").waitFor();
    await button(p, "Organize").click();
    await p.getByRole("dialog").getByText("Finance").click();
    await p.getByRole("dialog").waitFor({ state: "hidden" });
    await button(p, "Finance").click();
    // A key acts on the opened message, so wait for that and not only for its row.
    await p.locator(".reader h2").filter({ hasText: "Revised brand" }).waitFor();
    await p.keyboard.press("e");
    await button(p, "Move to inbox").waitFor();
    await button(p, "Move to inbox").click();
    await button(p, "All accounts").click();
    await p.locator(".row").nth(3).waitFor();
    await p.locator(".row input").first().check();
    await p.locator(".row input").nth(1).check();
    await button(p, "Archive selected").click();
    await p.getByText("Archived 2 messages").waitFor();
    await button(p, "Undo").click();
    await p.getByText("Updated 2 messages").waitFor();
    await button(p, "Search filters").click();
    await p.locator("input[name=from]").fill("Maya");
    await button(p, "Search").click();
    await p.locator(".letter").filter({ hasText: "Hi Alex" }).waitFor();
    await p.keyboard.press("c");
    await label(p, "Subject").waitFor();
    await p.keyboard.press("Escape");
    await p.getByRole("dialog").waitFor({ state: "hidden" });
  });
});
test("native reply-all respects Reply-To, deduplicates, drops own addresses and keeps Bcc private", async () => {
  await fixture(1280, async (p) => {
    await expect(p.locator(".sender")).toContainText("Maya");
    await p.route("**/api/*/open", async (route) => {
      const response = await route.fetch();
      const d = await response.json();
      const person = (email: string) => ({ email });
      d.replyTo = [person("reply@example.com")];
      d.to = [person("alex@studiowest.example"), person("someone@example.org")];
      d.cc = [person("someone@example.org"), person("cc@example.com")];
      d.bcc = [person("private@example.org")];
      await route.fulfill({ response, json: d });
    });
    await p.locator(".hit").nth(1).click();
    await p.locator(".reader h2").filter({ hasText: "Revised brand" }).waitFor();
    await button(p, "Reply all").click();
    await expect(label(p, "To")).toHaveValue("reply@example.com, someone@example.org");
    await expect(label(p, "Cc")).toHaveValue("cc@example.com");
    await expect(label(p, "Bcc")).toHaveValue("");
  });
});
test("browser rendering blocks external images, forms, CSS and scripts while displaying a safe inline attachment", async () => {
  await fixture(1280, async (p) => {
    const { account, box } = await owner(p);
    const data =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    await box.drafts.save({
      from: account.email,
      kind: "new",
      to: [],
      cc: [],
      bcc: [],
      subject: "Safe render",
      text: "Test",
      html: '<img src="https://tracker.example/hello"><img src="cid:pixel"><b style="background:url(https://tracker.example/2)">Hello</b><form>bad</form><script>throw Error("unexpected")</script>',
      files: [
        {
          type: "image/png",
          name: "logo.png",
          cid: "pixel",
          size: Buffer.from(data, "base64").length,
          data,
        },
      ],
    });
    await p.locator("nav button").filter({ hasText: "Drafts" }).click();
    await expect(p.locator(".letter img")).toHaveAttribute("src", /^data:image\/png/);
    await expect(p.locator(".letter script,.letter form,.letter [style]")).toHaveCount(0);
  });
});
test("a message that is only a remote picture says why it looks empty", async () => {
  await fixture(1280, async (p) => {
    const { save } = (await owner(p)).box.drafts;
    const html = '<div><img src="https://tracker.example/letter.png"></div>';
    await save({ ...input, subject: "Picture", text: "", html });
    await p.locator("nav button").filter({ hasText: "Drafts" }).click();
    await expect(p.locator(".paper")).toContainText("This message has no text");
    await expect(p.locator(".paper")).not.toContainText("tracker.example");
  });
});
test("a draft opens with the sender that the account offers, in whatever capitals it was saved", async () => {
  await fixture(1280, async (p) => {
    const { box, account } = await owner(p);
    await box.drafts.save({ ...input, from: account.email.toUpperCase(), subject: "Capitals" });
    await p.locator("nav button").filter({ hasText: "Drafts" }).click();
    await button(p, "Edit draft").click();
    await expect(label(p, "Subject")).toHaveValue("Capitals");
    await label(p, "Message body").fill("Changed");
    await button(p, "Review").click();
    await expect(p.locator(".review")).toContainText("From " + account.email);
  });
});
test("the reader names an attachment that only Outlook can open, and does not begin a forward without it", async () => {
  await fixture(1360, async (p) => {
    await p.route("**/open", async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), omitted: ["Attached mail"] },
      });
    });
    await p.reload();
    await expect(p.locator(".attachments")).toContainText("Attached mail");
    await button(p, "Forward").click();
    await expect(p.getByRole("alert")).toContainText("Forward it in Outlook");
    await expect(p.getByRole("dialog")).toHaveCount(0);
  });
});
test("a draft is no message to answer or forward, and a copy of one stays in its conversation", async () => {
  await fixture(1280, async (p) => {
    const { search, box } = await owner(p);
    const parent = must((await search({ folder: "inbox" })).items[0]);
    const draft = await box.drafts.save({
      ...input,
      kind: "reply",
      parent: parent.id,
      subject: "Answer",
    });
    await p.locator("nav button").filter({ hasText: "Drafts" }).click();
    await button(p, "Edit draft").waitFor();
    for (const key of ["r", "a", "f"]) await p.keyboard.press(key);
    await expect(p.getByRole("dialog")).toHaveCount(0);
    await button(p, "Edit draft").click();
    // Somebody else changes the draft meanwhile.
    await box.drafts.save({
      ...input,
      draftId: draft.draftId,
      revision: draft.revision,
      subject: "Answer",
    });
    await label(p, "Message body").fill("My copy");
    p.once("dialog", (d) => d.accept());
    await button(p, "Save as copy").click();
    await p.getByText("Saved in demo", { exact: true }).waitFor();
    const { items } = await search({ folder: "drafts", subject: "Answer" });
    assert.deepEqual(
      items.map((m) => m.thread),
      [parent.thread, parent.thread],
    );
  });
});
test("the list says how many messages the provider could not give, and the accounts say whose", async () => {
  await fixture(1360, async (p) => {
    await p.route("**/api/overview", async (route) => {
      const response = await route.fetch(),
        overview = (await response.json()) as Overview;
      must(overview.accounts[0]).missing = 1;
      await route.fulfill({ response, json: overview });
    });
    await p.reload();
    await button(p, "1 message is missing. The provider could not give it yet.").click();
    const first = p.locator(".manage details").first();
    await first.click();
    await expect(first).toContainText("1 message is missing");
  });
});
test("nothing is sent before the person reviewed the message, and only what they saw is sent", async () => {
  await fixture(1280, async (p) => {
    const sends: string[] = [];
    p.on("request", (r) => {
      if (r.url().endsWith("/send")) sends.push(r.url());
    });
    const { box, search } = await owner(p);
    await button(p, "Compose C").click();
    await label(p, "To").fill("person@example.com");
    await label(p, "Subject").fill("Lunch");
    await label(p, "Message body").fill("First text");
    await expect(button(p, "Send now")).toHaveCount(0);
    await button(p, "Review").click();
    await expect(p.locator(".review")).toContainText("First text");
    await button(p, "Edit").click();
    await expect(button(p, "Send now")).toHaveCount(0);
    await label(p, "Message body").fill("Second text");
    await button(p, "Review").click();
    await expect(p.locator(".review")).toContainText("Second text");
    await expect(p.locator(".review")).toContainText("person@example.com");
    const { id, revision } = must((await search({ folder: "drafts", subject: "Lunch" })).items[0]);
    const other = {
      ...input,
      draftId: id,
      revision,
      subject: "Lunch",
      text: "Changed in another client",
    };
    await box.drafts.save(other);
    assert.deepEqual(sends, []);
    await button(p, "Send now").click();
    await expect(p.getByRole("alert")).toContainText("changed elsewhere");
    assert.equal(sends.length, 1);
    await button(p, "Edit").click();
    await expect(label(p, "Message body")).toContainText("Second text");
    assert.equal((await search({ folder: "sent", subject: "Lunch" })).total, 0);
  });
});
test("hostile mail runs no script, loads nothing and cannot cover the page", async () => {
  await fixture(1280, async (p) => {
    const { save } = (await owner(p)).box.drafts;
    await save({
      ...input,
      subject: "Hostile",
      html: [
        '<img src=x onerror=alert(1)><svg onload=alert(2)></svg><iframe srcdoc="<script>alert(3)</script>"></iframe>',
        '<div class="shade" style="position:fixed;inset:0">Cover</div>',
        '<a href="javascript:alert(4)">Click me</a><math><a href="javascript:alert(5)">or me</a></math>',
        '<base href="https://evil.example"><link rel="stylesheet" href="https://tracker.example/x.css">',
        '<p title="</p><img src=x onerror=alert(6)>">End of the letter</p>',
      ].join(""),
    });
    await p.locator("nav button").filter({ hasText: "Drafts" }).click();
    await expect(p.locator(".letter")).toContainText("End of the letter");
    await p.locator(".letter").getByText("Click me").click();
    await expect(
      p.locator(".letter :is(svg,iframe,img,base,link,[class],[style],[title])"),
    ).toHaveCount(0);
    await button(p, "Edit draft").click();
    await expect(label(p, "Message body")).toContainText("End of the letter");
  });
});
/** Opens the composer with a message to somebody, and reviews it. */
async function review(p: Page) {
  await button(p, "Compose C").click();
  await label(p, "To").fill("person@example.com");
  await label(p, "Subject").fill("Lunch");
  await label(p, "Message body").fill("First text");
  await button(p, "Review").click();
}
type Asked = { draftId: string; revision: string; key: string };
/** Answers requests to send as a provider that `state` describes, and lets the rest through to the demo. */
async function answering(
  p: Page,
  answer: (asked: Asked) => { status?: number; json: object } | undefined,
) {
  await p.route("**/send", async (route) => {
    const asked = route.request().postDataJSON() as Asked;
    const own = answer(asked);
    await (own ? route.fulfill(own) : route.continue());
  });
}
for (const edited of [false, true])
  test(
    "a refused message can be sent from the same composer" +
      (edited ? " after an edit" : " as it was"),
    async () => {
      await fixture(1280, async (p) => {
        // As the server does it: the answer to one key never changes.
        let refused = "";
        await answering(p, ({ key, ...asked }) => {
          refused ||= key;
          return key === refused ? { json: { ...asked, id: key, state: "rejected" } } : undefined;
        });
        await review(p);
        await button(p, "Send now").click();
        await expect(p.getByRole("alert")).toContainText("was not sent");
        if (edited) {
          await button(p, "Edit").click();
          await label(p, "Message body").fill("Second text");
          await button(p, "Review").click();
          await expect(p.locator(".review")).toContainText("Second text");
        }
        await button(p, "Send now").click();
        await p.getByText("Sent to demo Sent folder", { exact: true }).waitFor();
        const { items } = await (await owner(p)).search({ folder: "sent", subject: "Lunch" });
        assert.deepEqual(
          items.map((m) => m.preview),
          [edited ? "Second text" : "First text"],
        );
      });
    },
  );
test("a message that may have been sent can only go out as a copy, after a look in Sent", async () => {
  await fixture(1280, async (p) => {
    let unclear = "";
    await answering(p, ({ key, ...asked }) => {
      if (unclear && asked.draftId !== unclear) return undefined;
      const again = {
        code: "duplicate",
        message: "Already submitted. Check Sent before trying again.",
      };
      if (unclear) return { status: 409, json: again };
      unclear = asked.draftId;
      return { json: { ...asked, id: key, state: "checking" } };
    });
    await review(p);
    await button(p, "Send now").click();
    await expect(p.getByRole("alert")).toContainText("Look in Sent first");
    await expect(button(p, "Save as copy")).toBeVisible();
    await expect(p.locator("footer button").filter({ hasText: /Review|Send now/ })).toHaveCount(0);
    // The way out is still there for who comes back later.
    await button(p, "Close composer").click();
    await p.locator("nav button").filter({ hasText: "Drafts" }).click();
    await button(p, "Edit draft").click();
    await button(p, "Review").click();
    await button(p, "Send now").click();
    await expect(p.getByRole("alert")).toContainText("Look in Sent first");
    await label(p, "Message body").fill("Second text");
    await expect(p.getByRole("alert")).toContainText("Look in Sent first");
    p.once("dialog", (d) => d.accept());
    await button(p, "Save as copy").click();
    await button(p, "Review").click();
    await expect(p.locator(".review")).toContainText("Second text");
    await button(p, "Send now").click();
    await p.getByText("Sent to demo Sent folder", { exact: true }).waitFor();
    assert.equal((await (await owner(p)).search({ folder: "sent", subject: "Lunch" })).total, 1);
  });
});

test("a person in several organizations chooses which one a new mailbox is for", async () => {
  const { app, people, one, home, sdk, a } = await setup({ gmail: client });
  const second = people.organization("Workshop");
  people.join(one.id, second);
  const context = await browser.newContext({ viewport: { width: 390, height: 860 } });
  try {
    const p = await context.newPage();
    p.setDefaultTimeout(4500);
    const asked: unknown[] = [];
    // The page is at the address that the server knows, and every request goes to the app itself.
    await context.route("**/*", async (route) => {
      const r = route.request(),
        { pathname } = new URL(r.url());
      if (pathname === "/api/connect") {
        asked.push(r.postDataJSON());
        return route.fulfill({ status: 400, json: { code: "x", message: "Not now." } });
      }
      const body = r.postData();
      const headers = { ...r.headers(), cookie: one.cookie };
      const res = await app.request(r.url(), {
        method: r.method(),
        headers,
        ...(body && { body }),
      });
      return route.fulfill({
        status: res.status,
        contentType: res.headers.get("content-type") ?? "",
        body: Buffer.from(await res.arrayBuffer()),
      });
    });
    await p.goto(origin);
    await button(p, "Navigation").click();
    await button(p, "Account settings").click();
    await expect(p.getByText(a.email + " · Studio")).toBeVisible();
    await p.getByLabel("Connect a mailbox for").selectOption("Workshop");
    await p.getByRole("button", { name: "Connect Gmail" }).click();
    await expect(p.getByRole("alert")).toHaveText("Not now.");
    assert.deepEqual(asked, [{ provider: "gmail", organization: second }]);
    assert.equal((await sdk.overview()).accounts[0]?.organization, home);
  } finally {
    await context.close();
  }
});
