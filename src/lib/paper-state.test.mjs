import assert from "node:assert/strict";
import { test } from "node:test";

import { applyEvent, applyFetched, initialState, startJob } from "./paper-state.ts";

const paper = (title) => ({
  sections: [{ title, difficulty: "Easy", instruction: "", questions: [] }],
});
const running = { jobId: "a", status: "generating", paper: null };

test("'completed' arriving before a slow fetch is not undone by it", () => {
  const done = applyEvent(running, { jobId: "a", status: "completed", paper: paper("new") });
  // This answer was written before the job finished, but arrived after.
  const after = applyFetched(done, { jobId: "a", status: "generating" }, "a");
  assert.deepEqual(after, { jobId: "a", status: "completed", paper: paper("new") });
});

test("a new job can show progress after the last one finished", () => {
  const done = { jobId: "a", status: "completed", paper: paper("old") };
  const next = applyEvent(startJob(done, "b"), { jobId: "b", status: "generating" });
  assert.deepEqual(next, { jobId: "b", status: "generating", paper: paper("old") });
});

test("a late event or fetch for the previous job is ignored", () => {
  const next = startJob({ jobId: "a", status: "completed", paper: paper("old") }, "b");
  const late = { jobId: "a", status: "completed", paper: paper("late") };
  assert.deepEqual(applyEvent(next, late), next);
  assert.deepEqual(applyFetched(next, late, "a"), next);
});

test("a failed regeneration keeps the old paper", () => {
  const next = startJob({ jobId: "a", status: "completed", paper: paper("old") }, "b");
  const failed = applyEvent(next, { jobId: "b", status: "failed" });
  assert.deepEqual(failed, { jobId: "b", status: "failed", paper: paper("old") });
});

test("a fetch adopts the assignment's current job", () => {
  assert.equal(applyFetched(initialState, { jobId: "a", status: "queued" }, null).jobId, "a");
  // e.g. regenerated from another tab
  assert.equal(applyFetched(running, { jobId: "b", status: "queued" }, "a").jobId, "b");
});

test("starting a job already being followed doesn't reset it", () => {
  const done = { jobId: "a", status: "completed", paper: paper("new") };
  assert.deepEqual(startJob(done, "a"), done);
});

test("the reason for a failure is shown until the next job starts", () => {
  const why = "Today's free limit is reached, try again tomorrow";
  const failed = applyEvent(running, { jobId: "a", status: "failed", failureReason: why });
  assert.equal(failed.failureReason, why);
  assert.equal(startJob(failed, "b").failureReason, undefined);
});
