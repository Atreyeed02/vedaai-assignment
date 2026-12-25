import { useEffect, useState } from "react";

export const SLOW_AFTER_MS = 4000;
export const WAKING_MESSAGE = "Waking up the server, this can take a minute.";

/** Reports true once the wait is slow, and false when the returned function ends it. */
export function watchSlow(setSlow: (slow: boolean) => void) {
  const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
  return () => {
    clearTimeout(timer);
    setSlow(false);
  };
}

/** True while we have been waiting for the server for more than 4 seconds. */
export function useSlow(waiting: boolean) {
  const [slow, setSlow] = useState(false);
  useEffect(() => (waiting ? watchSlow(setSlow) : undefined), [waiting]);
  return slow;
}
