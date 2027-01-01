/** A reporter for Node's test runner: one line of JSON for each test that failed, for fails-first.ts. */
export default async function* failures(events) {
  for await (const { type, data } of events) {
    if (type !== "test:fail") continue;
    const { failureType, cause } = data.details.error;
    // That a test below it failed says nothing new.
    if (failureType === "subtestsFailed") continue;
    // Node says no more about a file that ends before its first test.
    if (cause === "test failed") {
      yield `${JSON.stringify({ name: data.name, message: "SyntaxError: the file did not start" })}\n`;
      continue;
    }
    const message = [cause?.name, cause?.code, cause?.message ?? cause, failureType].join(" ");
    yield `${JSON.stringify({ name: data.name, message })}\n`;
  }
}
