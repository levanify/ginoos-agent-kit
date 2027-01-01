import { tests } from "../../../src/vitest.ts";

export default tests({
  plain: ["plain.ts"],
  own: { include: ["own.ts"], keep: ["PRODUCT_ORIGIN"], setup: ["./first.ts"] },
  alone: ["alone.ts"],
});
