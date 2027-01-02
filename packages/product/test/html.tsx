/** Text from people stays text, wherever a page puts it. Node cannot read these tags, so `html.test.ts` opens this file. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Child, raw } from "@miso-agent-stack/product/html/jsx-runtime";

const HOSTILE = `</p><script>alert("1")</script><b onclick='x'>&lt;`;
const SAFE =
  "&lt;/p&gt;&lt;script&gt;alert(&quot;1&quot;)&lt;/script&gt;&lt;b onclick=&#39;x&#39;&gt;&amp;lt;";
/** As it comes from a request, where the types say nothing. */
const given = (value: unknown) => value as Child;

test("hostile text stays text in every place of a page", () => {
  const Card = ({ title, children }: { title: Child; children?: Child }) => (
    <section title={String(title)}>
      <h2>{title}</h2>
      {children}
    </section>
  );
  const Bare = ({ text }: { text: string }) => text;
  assert.equal(String(<p>{HOSTILE}</p>), `<p>${SAFE}</p>`);
  assert.equal(String(<a href={HOSTILE}>x</a>), `<a href="${SAFE}">x</a>`);
  assert.equal(String(<p>{[HOSTILE, [HOSTILE]]}</p>), `<p>${SAFE}${SAFE}</p>`);
  assert.equal(String(<Bare text={HOSTILE} />), SAFE);
  assert.equal(
    String(
      <Card title={HOSTILE}>
        <i>{HOSTILE}</i>
      </Card>,
    ),
    `<section title="${SAFE}"><h2>${SAFE}</h2><i>${SAFE}</i></section>`,
  );
  assert.equal(String(<p title={"it's"}>{'"'}</p>), '<p title="it&#39;s">&quot;</p>');
});

test("nothing that comes as data can pass for markup", () => {
  const markup = "<b>hello</b>";
  const forged = [
    { isEscaped: true, toString: () => markup },
    Object.assign(new String(markup), { isEscaped: true }),
    JSON.parse(`{"isEscaped":true,"value":"${markup}"}`),
    Promise.resolve(markup),
    () => markup,
    JSON.parse(JSON.stringify(raw(markup))),
    structuredClone({ ...raw(markup), toString: undefined }),
  ];
  for (const each of forged) {
    assert.throws(() => String(<p>{given(each)}</p>), TypeError);
    assert.throws(() => String(<p title={given(each) as string}>x</p>), TypeError);
  }
  assert.equal(String(<p>{raw(markup)}</p>), `<p>${markup}</p>`);
});

test("tags without one around them are drawn one after the other", () => {
  assert.equal(
    String(
      <>
        <i>{HOSTILE}</i>
        <b />
        {0}
      </>,
    ),
    `<i>${SAFE}</i><b></b>0`,
  );
});

test("an address that is code is no link", () => {
  const code = [
    "javascript:alert(1)",
    " JavaScript:alert(1)",
    "java\nscript:alert(1)",
    "\u0001javascript:x",
    "vbscript:x",
  ];
  for (const each of code) {
    assert.equal(String(<a href={each}>a</a>), "<a>a</a>");
    assert.equal(String(<iframe title="a" src={each} />), '<iframe title="a"></iframe>');
    assert.equal(String(<form action={each} />), "<form></form>");
    assert.equal(
      String(
        <button type="submit" formaction={each}>
          a
        </button>,
      ),
      '<button type="submit">a</button>',
    );
    assert.equal(String(<object title="a" data={each} />), '<object title="a"></object>');
    assert.equal(String(<use xlink:href={each} />), "<use></use>");
    assert.equal(String(<a {...{ HREF: each }}>a</a>), "<a>a</a>");
  }
  // This text stays as it is after a browser has read the signs, so it is no code.
  assert.equal(
    String(<a {...{ href: "javascript&#58;x" }}>a</a>),
    '<a href="javascript&amp;#58;x">a</a>',
  );
  for (const each of [
    "/a?b=javascript:x",
    "https://example.com/",
    "mailto:a@example.com",
    "javascript.html",
    "#javascript:",
  ])
    assert.equal(String(<a href={each}>a</a>), `<a href="${each}">a</a>`);
  assert.equal(String(<p title="javascript: a book" />), '<p title="javascript: a book"></p>');
});

test("only raw puts in markup, styles or scripts", () => {
  assert.equal(String(<script>{raw("a('b')")}</script>), "<script>a('b')</script>");
  assert.equal(String(<style>{[raw("a{}"), null]}</style>), "<style>a{}</style>");
  assert.equal(String(<script src="/a.js" />), '<script src="/a.js"></script>');
  assert.throws(() => String(<script>{"alert(1)"}</script>), TypeError);
  assert.throws(() => String(<style>{[raw("a{}"), "b{}"]}</style>), TypeError);
  for (const name of ["srcdoc", "srcDoc", "onclick", "onClick"])
    assert.throws(() => String(<p {...{ [name]: "x" }} />), TypeError);
  assert.throws(
    () => String(<p {...{ dangerouslySetInnerHTML: given({ __html: "<b>" }) }} />),
    TypeError,
  );
});

test("a name cannot bring another attribute or tag with it", () => {
  for (const name of ['x" onclick="y', "a b", "a>", "a=b", "", "<a", "a\n", "a/"]) {
    assert.throws(() => String(<p {...{ [name]: "1" }} />), TypeError);
    const Named = name as "p";
    if (name) assert.throws(() => String(<Named />), TypeError);
  }
});

test("tags are written as HTML wants them", () => {
  assert.equal(
    String(<input type="checkbox" checked disabled={false} />),
    '<input type="checkbox" checked=""/>',
  );
  // Only these are on or off. For all others `true` is a word that somebody reads.
  assert.equal(
    String(<p aria-hidden={true} data-copy data-off={false} />),
    '<p aria-hidden="true" data-copy="true" data-off="false"></p>',
  );
  assert.equal(
    String(<p class={undefined}>{[0, null, undefined, true, false, "", 1.5]}</p>),
    "<p>01.5</p>",
  );
  assert.equal(String(<br />), "<br/>");
  assert.equal(String(<svg viewBox="0 0 1 1" />), '<svg viewBox="0 0 1 1"></svg>');
  assert.equal(
    String(<agent-share address="/a?b&c" open />),
    '<agent-share address="/a?b&amp;c" open=""></agent-share>',
  );
  assert.equal(String(<li key="1">a</li>), "<li>a</li>");
});

test("a tag or an attribute that HTML does not have is a mistake for TypeScript", () => {
  // @ts-expect-error -- there is no such tag
  assert.equal(String(<buton />), "<buton></buton>");
  // @ts-expect-error -- HTML calls it `class`
  assert.equal(String(<p className="a" />), '<p className="a"></p>');
  // @ts-expect-error -- a page waits for nothing: read it before
  assert.throws(() => <p>{Promise.resolve("a")}</p>, TypeError);
});
