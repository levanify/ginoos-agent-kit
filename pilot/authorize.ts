import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { Schema } from "effect";
import { chromium } from "playwright";

/** The texts of an answer that are needed here. */
const textsIn = <Name extends string>(...names: Name[]) =>
  Schema.decodeUnknownSync(Schema.Record(Schema.Literals(names), Schema.String));
const issuersIn = Schema.decodeUnknownSync(
  Schema.Struct({ authorization_servers: Schema.Array(Schema.String) }),
);

// The test browser uses only ephemeral users and the local Access server.
export async function authorize(resource: string, ownerKey: string) {
  const url = new URL(resource);
  const challenge = await fetch(url, { method: "POST" });
  assert.equal(challenge.status, 401);
  const metadata = challenge.headers
    .get("www-authenticate")
    ?.match(/resource_metadata="([^"]+)"/)?.[1];
  assert.equal(metadata, `${url.origin}/.well-known/oauth-protected-resource/mcp`);
  const {
    authorization_servers: [issuer],
  } = issuersIn(await (await fetch(metadata)).json());
  assert.equal(issuer, "http://127.0.0.1:19671");
  const server = textsIn(
    "authorization_endpoint",
    "registration_endpoint",
    "token_endpoint",
  )(await (await fetch(`${issuer}/.well-known/oauth-authorization-server`)).json());
  for (const endpoint of Object.values(server)) assert.equal(new URL(endpoint).origin, issuer);
  const callback = "http://127.0.0.1:33418/callback";
  const register = await fetch(server.registration_endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Pilot browser",
      redirect_uris: [callback],
      token_endpoint_auth_method: "none",
    }),
  });
  const { client_id } = textsIn("client_id")(await register.json());
  const verifier = randomBytes(40).toString("base64url");
  const state = randomBytes(16).toString("hex");
  const query = new URLSearchParams({
    client_id,
    redirect_uri: callback,
    resource,
    response_type: "code",
    scope: "read write publish offline_access",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: "chrome" }),
    headless: true,
  });
  try {
    const tab = await browser.newPage();
    tab.setDefaultTimeout(8500);
    await tab.route(`${callback}**`, (route) =>
      route.fulfill({ contentType: "text/plain", body: "Authorized" }),
    );
    await tab.goto(`${server.authorization_endpoint}?${query}`);
    assert.equal(new URL(tab.url()).origin, issuer);
    await tab.getByText("I run this server").click();
    await tab.locator("input[name=key]").fill(ownerKey);
    await tab.getByRole("button", { name: "Sign in with the owner key" }).click();
    const product = tab.getByRole("checkbox", { name: "Office", exact: true });
    await product.waitFor();
    assert.ok(await product.isChecked());
    const future = tab.locator("[name=allProducts]");
    assert.equal(await future.isChecked(), true);
    await tab.locator("[name=scope][value=publish]").check();
    await tab.getByRole("button", { name: "Allow", exact: true }).click();
    await tab.waitForURL(`${callback}**`);
    const params = new URL(tab.url()).searchParams;
    assert.equal(params.get("state"), state);
    const code = params.get("code");
    assert.ok(code);
    const exchange = await fetch(server.token_endpoint, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        client_id,
        redirect_uri: callback,
        resource,
      }),
    });
    const tokens = textsIn("access_token")(await exchange.json());
    console.log("Browser login, consent, OAuth discovery and PKCE passed");
    return tokens.access_token;
  } finally {
    await browser.close();
  }
}
