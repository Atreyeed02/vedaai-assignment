// The real queue, worker, Redis pub/sub and Socket.IO. Only Gemini and
// MongoDB are faked. Needs REDIS_URL; skipped without it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { before, test } from "node:test";
import { Queue, QueueEvents, Worker } from "bullmq";
import IORedis from "ioredis";
import { io as connect, Socket } from "socket.io-client";

import { InvalidPaperError, PermanentGenerationError } from "../src/ai/generatePaper";
import type { Paper } from "../src/ai/paperSchema";
import { PaperEvent, publishPaperEvent } from "../src/events/paperEvents";
import type { PaperJobData } from "../src/queues/paperQueue";
import { initSocket } from "../src/socket";
import { AssignmentUpdate, processPaperJob } from "../src/workers/processPaperJob";
import { goodPaper, request } from "./support";

const url = process.env.REDIS_URL;
const skip = url ? false : "set REDIS_URL to run";
const newRedis = () => new IORedis(url as string, { maxRetriesPerRequest: null });

const servers: string[] = [];
before(async () => {
  if (skip) return;
  // two servers, as when the backend is scaled out
  for (let i = 0; i < 2; i++) {
    const server = createServer();
    await initSocket(server, newRedis());
    await new Promise<void>((resolve) => server.listen(0, resolve));
    servers.push(`http://localhost:${(server.address() as AddressInfo).port}`);
  }
});

/** Runs one job against scripted Gemini outcomes; returns everything observable. */
async function run(outcomes: (Paper | Error)[], publish = publishPaperEvent) {
  const name = `test-${randomUUID()}`;
  const redis = newRedis();
  const queue = new Queue<PaperJobData>(name, { connection: redis });
  const queueEvents = new QueueEvents(name, { connection: newRedis() });
  await queueEvents.waitUntilReady();

  const jobId = randomUUID();
  const heard: string[][] = [[], []];
  const sockets: Socket[] = [];
  for (const [i, server] of servers.entries()) {
    const socket = connect(server);
    socket.on("paper-status", (e: PaperEvent) => heard[i].push(e.status));
    await socket.emitWithAck("watch-job", jobId);
    sockets.push(socket);
  }
  const stranger = connect(servers[0]);
  const overheard: PaperEvent[] = [];
  stranger.on("paper-status", (e: PaperEvent) => overheard.push(e));
  await stranger.emitWithAck("watch-job", "another-job");

  let calls = 0;
  const saved: AssignmentUpdate[] = [];
  const worker = new Worker<PaperJobData>(
    name,
    (job) =>
      processPaperJob(job, {
        load: async () => request,
        save: async (_id, _jobId, update) => saved.push(update) > 0,
        generate: async () => {
          const outcome = outcomes[calls++];
          if (outcome instanceof Error) throw outcome;
          return outcome;
        },
        publish: (event) => publish(redis, event),
      }),
    { connection: newRedis() }
  );

  const job = await queue.add(
    "generate-paper",
    { assignmentId: "a1" },
    { jobId, attempts: 3, backoff: { type: "exponential", delay: 20 } }
  );
  await job.waitUntilFinished(queueEvents, 10_000).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 100)); // let sockets deliver

  const state = await job.getState();
  [...sockets, stranger].forEach((s) => s.close());
  await worker.close();
  await queue.obliterate({ force: true });
  return { state, calls, saved, heard, overheard };
}

test("malformed output is retried and only the valid paper is saved", { skip }, async () => {
  const bad = new InvalidPaperError("not JSON");
  const r = await run([bad, bad, goodPaper()]);
  assert.equal(r.state, "completed");
  assert.equal(r.calls, 3);
  assert.deepEqual(r.saved.filter((u) => u.generatedPaper), [
    { status: "completed", generatedPaper: goodPaper() },
  ]);
  const expected = ["generating", "retrying", "generating", "retrying", "generating", "completed"];
  // both servers' browsers hear it, though one worker published it
  assert.deepEqual(r.heard, [expected, expected]);
  assert.deepEqual(r.overheard, []);
});

test("after three failures the job is failed for good", { skip }, async () => {
  const down = new Error("503");
  const r = await run([down, down, down, goodPaper()]);
  assert.equal(r.state, "failed");
  assert.equal(r.calls, 3);
  assert.equal(r.saved.at(-1)?.status, "failed");
  assert.equal(r.heard[0].at(-1), "failed");
});

test("a permanent error is not retried", { skip }, async () => {
  const r = await run([new PermanentGenerationError("bad key"), goodPaper()]);
  assert.equal(r.state, "failed");
  assert.equal(r.calls, 1);
  assert.deepEqual(r.heard[0], ["generating", "failed"]);
});

test("a failed publish never causes a retry or a second paid call", { skip }, async () => {
  for (const failing of [["completed"], ["generating", "completed"]]) {
    const r = await run([goodPaper(), goodPaper()], async (_redis, event) => {
      if (failing.includes(event.status)) throw new Error("Redis publish failed");
    });
    assert.equal(r.calls, 1);
    assert.equal(r.state, "completed");
    assert.deepEqual(r.saved.map((u) => u.status), ["generating", "completed"]);
  }
});
