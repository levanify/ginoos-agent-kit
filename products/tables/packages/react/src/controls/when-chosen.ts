import type { ChangeEvent } from "react";

/** What a select does with its new value. The page only gives a text, so it is looked up in what there was to choose. */
export const whenChosen =
  <One extends string>(among: readonly One[], use: (one: One) => void) =>
  ({ currentTarget: { value } }: ChangeEvent<HTMLSelectElement>): void => {
    const one = among.find((choice) => choice === value);
    if (one !== undefined) use(one);
  };
