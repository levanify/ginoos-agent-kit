/** A program whose port is taken, as often as `TAKEN` says. Each start adds a line to the file `STARTS`. */
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { ready } from "../../src/program.ts";

const { STARTS = "", TAKEN, PORT, HOST } = process.env;
appendFileSync(STARTS, `${PORT}\n`);
const starts = readFileSync(STARTS, "utf8").trim().split("\n").length;
const server = createServer();
const listen = () => {
  const nobody = { able: {}, without: {}, nobody: {}, elsewhere: {}, losing: {} };
  server.listen(Number(PORT), HOST, () =>
    ready({ origin: `http://${HOST}:${PORT}`, callers: nobody }),
  );
};
if (starts > Number(TAKEN)) listen();
// Somebody else was faster.
else createServer().listen(Number(PORT), HOST, listen);
