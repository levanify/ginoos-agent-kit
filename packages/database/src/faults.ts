/** Where a test gets between the product and its database. Only `testing.ts` sets it, and nothing that ships imports that. */
import type { Driver } from "./driver.ts";

export const between: { wrap?: (driver: Driver) => Driver } = {};
