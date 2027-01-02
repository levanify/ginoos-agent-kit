import { useSyncExternalStore } from "react";

const long = 60_000;
const minuteNow = (): number => Math.floor(Date.now() / long) * long;
/** Calls at the start of every minute. */
function everyMinute(tell: () => void): () => void {
  let timer = setTimeout(
    function next() {
      timer = setTimeout(next, minuteNow() + long - Date.now());
      tell();
    },
    minuteNow() + long - Date.now(),
  );
  return () => clearTimeout(timer);
}
/** The minute that it is, in milliseconds. What shows it is drawn again when the next one begins. */
export const useMinute = (): number => useSyncExternalStore(everyMinute, minuteNow, minuteNow);
