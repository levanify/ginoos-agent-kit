// Loaded before `src/main.ts` by tests/killed.test.ts, in the process of the server. What the server asks Google or
// Microsoft goes to the stand-in of the test instead, and the process can end at the moment that DIES names.
const { STAND_IN, DIES } = process.env;
const web = globalThis.fetch;
const die = () => process.kill(process.pid, "SIGKILL");
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const sends = /\/(drafts\/send|messages\/d\/send)$/.test(url.pathname);
  if (sends && DIES === "before the request") die();
  const answer = await web(STAND_IN + "/" + url.host + url.pathname + url.search, init);
  if (sends && DIES === "with the answer") die();
  return answer;
};
export {};
