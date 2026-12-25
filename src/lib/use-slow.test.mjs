import assert from "node:assert/strict";
import { test } from "node:test";

import { SLOW_AFTER_MS, watchSlow } from "./use-slow.ts";

test("the wait counts as slow after 4 seconds, until the server answers", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let slow = false;
  const answered = watchSlow((value) => (slow = value));

  t.mock.timers.tick(SLOW_AFTER_MS - 1);
  assert.equal(slow, false);
  t.mock.timers.tick(1);
  assert.equal(slow, true);
  answered();
  assert.equal(slow, false);
});

test("a quick answer never counts as slow", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let slow = false;
  watchSlow((value) => (slow = value))();
  t.mock.timers.tick(SLOW_AFTER_MS * 2);
  assert.equal(slow, false);
});
