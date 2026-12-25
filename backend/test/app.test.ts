// The real Express app, queue, worker, Redis and MongoDB. Only Gemini is faked.
// Needs REDIS_URL and TEST_MONGO_URI; skipped without them. It never reads
// MONGO_URI or .env, which may point at real data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, IncomingMessage, request as httpRequest, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { text as readAll } from "node:stream/consumers";
import { after, before, beforeEach, test } from "node:test";
import mongoose from "mongoose";

import type AssignmentModel from "../src/models/Assignment";
import type * as PaperQueue from "../src/queues/paperQueue";
import type * as DailyLimit from "../src/ai/dailyLimit";
import type * as GeneratePaper from "../src/ai/generatePaper";
import type * as PaperWorker from "../src/workers/paperWorker";
import type { Paper } from "../src/ai/paperSchema";
import { goodPaper, request } from "./support";

const skip =
  process.env.REDIS_URL && process.env.TEST_MONGO_URI
    ? false
    : "set REDIS_URL and TEST_MONGO_URI to run";

let server: Server;
let Assignment: typeof AssignmentModel;
let queue: typeof PaperQueue;
let reserveDailyCall: typeof DailyLimit.reserveDailyCall;
let RateLimitedError: typeof GeneratePaper.RateLimitedError;
let startPaperWorker: typeof PaperWorker.startPaperWorker;

before(async () => {
  if (skip) return;
  // Its own Redis database number, so it can't take jobs from a running app.
  const redis = new URL(process.env.REDIS_URL as string);
  redis.pathname = "/15";
  process.env.REDIS_URL = redis.toString();
  // A new database each run: dropping it afterwards can't touch anything else.
  await mongoose.connect(process.env.TEST_MONGO_URI as string, {
    dbName: `vedaai_test_${randomUUID()}`,
  });

  // Imported here because these read REDIS_URL as they load.
  Assignment = (await import("../src/models/Assignment")).default;
  queue = await import("../src/queues/paperQueue");
  ({ reserveDailyCall } = await import("../src/ai/dailyLimit"));
  ({ RateLimitedError } = await import("../src/ai/generatePaper"));
  ({ startPaperWorker } = await import("../src/workers/paperWorker"));
  const app = (await import("../src/app")).default;
  server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
});

beforeEach(async () => {
  if (skip) return;
  await queue.paperQueue.obliterate({ force: true });
  // Database 15 is only for tests. Start each one with no calls counted.
  const { redisConnection } = await import("../src/redis");
  const counts = [
    ...(await redisConnection.keys("gemini-calls:*")),
    ...(await redisConnection.keys("papers-by-client:*")),
  ];
  if (counts.length > 0) await redisConnection.del(counts);
  process.env.GEMINI_DAILY_LIMIT = "100";
});

after(async () => {
  if (skip) return;
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await queue.paperQueue.close();
  const { redisConnection, failFastRedis } = await import("../src/redis");
  redisConnection.disconnect();
  failFastRedis.disconnect();
});

const paperTitled = (title: string) => {
  const paper = goodPaper();
  paper.sections[0].title = title;
  return paper;
};
const reload = async (id: unknown) => (await Assignment.findById(String(id)).lean())!;

const input = { ...request, dueDate: "2027-01-10" };

// Plain http, because fetch followed by --test-force-exit crashes Node on Windows.
async function call(method: string, path: string, body?: unknown, ip?: string) {
  const { port } = server.address() as AddressInfo;
  const req = httpRequest({
    port,
    method,
    path: `/api${path}`,
    agent: false,
    headers: {
      "Content-Type": "application/json",
      // a new client each time, so tests don't share a rate limit
      "X-Forwarded-For": ip ?? `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join(".")}`,
    },
  });
  req.end(body === undefined ? undefined : JSON.stringify(body));
  const [response] = (await once(req, "response")) as [IncomingMessage];
  const text = await readAll(response);
  return { status: response.statusCode, body: text.startsWith("{") ? JSON.parse(text) : text };
}

async function until(what: string, check: () => Promise<unknown>) {
  const deadline = Date.now() + 8000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting until ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test("assignment ids are random and the public list is gone", { skip }, async () => {
  const created = await call("POST", "/assignments", input);
  assert.equal(created.status, 201);
  assert.match(created.body.data._id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal((await call("GET", "/assignments")).status, 404);
});

test("creating a paper saves it, queues its job and answers at once", { skip }, async () => {
  const { status, body } = await call("POST", "/assignments", input);
  assert.equal(status, 201);
  assert.equal(body.success, true);

  const saved = await reload(body.data._id);
  assert.equal(saved.title, input.title);
  assert.equal(saved.status, "queued");
  assert.equal(saved.currentJobId, body.jobId);
  const job = await queue.paperQueue.getJob(body.jobId);
  assert.deepEqual(job?.data, { assignmentId: body.data._id });
  assert.equal(job?.opts.attempts, 3);
});

test("bad input is refused with 400, a reason, and nothing saved or queued", { skip }, async () => {
  const before = await Assignment.countDocuments();
  const row = input.questionTypes[0];
  for (const [bad, reason] of [
    [[], /body/],
    [undefined, /title/],
    [{}, /title/],
    [{ ...input, title: "  " }, /title/],
    [{ ...input, dueDate: "someday" }, /dueDate/],
    [{ ...input, questionTypes: [] }, /questionTypes/],
    [{ ...input, questionTypes: [{ ...row, type: "Riddle" }] }, /questionTypes.0.type/],
    [{ ...input, questionTypes: [{ ...row, count: 0 }] }, /questionTypes.0.count/],
    [{ ...input, questionTypes: [{ ...row, count: 31 }, { ...row, count: 30 }] }, /at most 60/],
  ] as const) {
    const { status, body } = await call("POST", "/assignments", bad);
    assert.equal(status, 400, JSON.stringify(bad));
    assert.equal(body.success, false);
    assert.match(body.message, reason);
  }
  assert.equal(await Assignment.countDocuments(), before);
  assert.equal(await queue.paperQueue.getWaitingCount(), 0);
});

test("an 11th paper in an hour is refused with 429, for that client only", { skip }, async () => {
  const [ip, otherIp] = ["10.1.1.1", "10.1.1.2"];
  // Rejected forms don't count.
  for (let i = 0; i < 3; i++) assert.equal((await call("POST", "/assignments", {}, ip)).status, 400);

  // At the same time, so none may slip past. Creating and regenerating share the limit.
  const replies = await Promise.all(Array.from({ length: 12 }, () => call("POST", "/assignments", input, ip)));
  assert.equal(replies.filter((r) => r.status === 201).length, 10);
  const refused = replies.filter((r) => r.status === 429);
  assert.equal(refused.length, 2);
  assert.match(refused[0].body.message, /Too many papers/);
  assert.equal(await queue.paperQueue.getWaitingCount(), 10);

  const { _id } = replies.find((r) => r.status === 201)!.body.data;
  assert.equal((await call("POST", `/assignments/${_id}/regenerate`, undefined, ip)).status, 429);
  assert.equal((await call("GET", `/assignments/${_id}`, undefined, ip)).status, 200); // reading is free
  assert.equal((await call("POST", "/assignments", input, otherIp)).status, 201);
});

test("the hourly count is in Redis, shared by servers, and expires", { skip }, async () => {
  const { RedisStore } = await import("../src/middleware/generationLimit");
  const { redisConnection } = await import("../src/redis");
  const [first, second] = [new RedisStore(), new RedisStore()]; // like two servers, or one restarted
  for (const store of [first, second]) store.init({ windowMs: 300 } as Parameters<typeof store.init>[0]);

  assert.equal((await first.increment("someone")).totalHits, 1);
  assert.equal((await second.increment("someone")).totalHits, 2);
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal((await second.increment("someone")).totalHits, 1); // a new hour

  // Taking one back after the hour has ended must not leave a count that never expires.
  await first.resetKey("someone");
  await first.decrement("someone");
  assert.ok((await redisConnection.pttl("papers-by-client:someone")) > 0);
});

test("a paper still loads after its queue job is deleted", { skip }, async () => {
  const doc = await Assignment.create({ ...input, status: "completed", generatedPaper: goodPaper() });
  const job = await queue.paperQueue.add("generate-paper", { assignmentId: String(doc._id) });
  await job.remove();

  const loaded = await call("GET", `/assignments/${doc._id}`);
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.data.status, "completed");
  assert.deepEqual(loaded.body.data.paper, goodPaper());

  assert.equal((await call("GET", `/assignments/${randomUUID()}`)).status, 404);
});

test("a late job can't overwrite a newer paper", { skip }, async () => {
  const doc = await Assignment.create({ ...input, currentJobId: "old" });
  const assignmentId = String(doc._id);
  let finishOld!: (paper: Paper) => void;
  let calls = 0;
  const worker = startPaperWorker(() => {
    calls++;
    return calls === 1
      ? new Promise<Paper>((resolve) => (finishOld = resolve))
      : Promise.resolve(paperTitled("new"));
  });

  const old = await queue.paperQueue.add("generate-paper", { assignmentId }, { jobId: "old" });
  await until("the old job is generating", async () => calls === 1);
  await Assignment.updateOne({ _id: assignmentId }, { currentJobId: "new" });
  await queue.paperQueue.add("generate-paper", { assignmentId }, { jobId: "new" });
  await until("the new paper is saved", async () => (await reload(assignmentId)).status === "completed");

  finishOld(paperTitled("old"));
  await until("the old job ends", async () => (await old.getState()) === "completed");
  assert.equal((await reload(assignmentId)).generatedPaper.sections[0].title, "new");

  // An outdated job that has not started yet must not pay for a paper at all.
  const outdated = await queue.paperQueue.add("generate-paper", { assignmentId }, { jobId: "older" });
  await until("the outdated job ends", async () => (await outdated.getState()) === "completed");
  assert.equal(calls, 2);
  await worker.close();
});

test("an assignment that can't be queued is marked failed", { skip }, async (t) => {
  t.mock.method(queue.paperQueue, "add", async () => {
    throw new Error("Redis is down");
  });
  const title = `Unqueued ${randomUUID()}`;
  assert.equal((await call("POST", "/assignments", { ...input, title })).status, 500);
  assert.equal((await Assignment.findOne({ title }).lean())?.status, "failed");
});

test("simultaneous Regenerates create one job, and the old paper stays until it is replaced", { skip }, async () => {
  const doc = await Assignment.create({
    ...input,
    status: "completed",
    currentJobId: "first",
    generatedPaper: paperTitled("old"),
  });
  const path = `/assignments/${doc._id}`;

  const replies = await Promise.all([1, 2, 3, 4, 5].map(() => call("POST", `${path}/regenerate`)));
  assert.deepEqual(replies.map((r) => r.status).sort(), [202, 409, 409, 409, 409]);
  assert.equal(await queue.paperQueue.getWaitingCount(), 1);

  const { jobId } = replies.find((r) => r.status === 202)!.body;
  const waiting = (await call("GET", path)).body.data;
  assert.deepEqual(waiting, { jobId, status: "queued", paper: paperTitled("old") });
  // Whoever is refused is told which job to follow instead.
  assert.ok(replies.every((r) => r.body.jobId === jobId));

  const worker = startPaperWorker(async () => paperTitled("new"));
  await until("the new paper is saved", async () => (await reload(doc._id)).status === "completed");
  await worker.close();
  // Same URL as before, so this is what a page refresh shows.
  assert.deepEqual((await call("GET", path)).body.data.paper, paperTitled("new"));
});

test("a job with no update for 10 minutes can be replaced", { skip }, async () => {
  const doc = await Assignment.create({ ...input, status: "generating", currentJobId: "stuck" });
  const path = `/assignments/${doc._id}/regenerate`;
  const minutesAgo = (n: number) =>
    Assignment.updateOne(
      { _id: doc._id },
      { updatedAt: new Date(Date.now() - n * 60_000) },
      { timestamps: false }
    );

  await minutesAgo(9);
  assert.equal((await call("POST", path)).status, 409);
  await minutesAgo(11);
  assert.equal((await call("POST", path)).status, 202);
  assert.notEqual((await reload(doc._id)).currentJobId, "stuck");
  assert.equal((await call("POST", `/assignments/${randomUUID()}/regenerate`)).status, 404);
});

test("a job that already saved its paper doesn't pay again if BullMQ reruns it", { skip }, async () => {
  const doc = await Assignment.create({
    ...input,
    status: "completed",
    currentJobId: "rerun",
    generatedPaper: paperTitled("saved"),
  });
  let calls = 0;
  const worker = startPaperWorker(async () => (calls++, paperTitled("second")));
  const job = await queue.paperQueue.add("generate-paper", { assignmentId: doc._id }, { jobId: "rerun" });
  await until("the rerun ends", async () => (await job.getState()) === "completed");
  await worker.close();
  assert.equal(calls, 0);
  assert.equal((await reload(doc._id)).generatedPaper.sections[0].title, "saved");
});

test("a paper whose worker crashed is marked failed and can be regenerated", { skip }, async () => {
  const created = await call("POST", "/assignments", input);
  const { _id } = created.body.data;
  // BullMQ notices a crash when a job's lock expires; make that quick here.
  const quick = { lockDuration: 300, stalledInterval: 200, maxStalledCount: 0 };

  let started = false;
  const crashing = startPaperWorker(() => {
    started = true;
    return new Promise<Paper>(() => {}); // never answers
  }, quick);
  await until("the job is running", async () => started);
  await crashing.close(true); // gone without finishing, like a killed process

  const next = startPaperWorker(async () => goodPaper(), quick);
  const job = (await queue.paperQueue.getJob(created.body.jobId))!;
  await until("BullMQ gives up on the job", async () => (await job.getState()) === "failed");
  await new Promise((resolve) => setTimeout(resolve, 200)); // time to record it
  assert.equal((await reload(_id)).status, "failed");

  assert.equal((await call("POST", `/assignments/${_id}/regenerate`)).status, 202);
  await until("the new paper is saved", async () => (await reload(_id)).status === "completed");
  await next.close();
});

test("a rate-limited job waits as long as Google asked before trying again", { skip }, async () => {
  const calledAt: number[] = [];
  const worker = startPaperWorker(async () => {
    calledAt.push(Date.now());
    if (calledAt.length === 1) throw new RateLimitedError("slow down", 700);
    return goodPaper();
  });
  const { body } = await call("POST", "/assignments", input);
  await until("the paper is saved", async () => (await reload(body.data._id)).status === "completed");
  await worker.close();
  const waited = calledAt[1] - calledAt[0];
  assert.ok(waited >= 700 && waited < 1700, `waited ${waited}ms`); // not the usual 2000
});

test("the daily limit holds for simultaneous calls and resets at midnight Pacific", { skip }, async () => {
  const { redisConnection } = await import("../src/redis");
  process.env.GEMINI_DAILY_LIMIT = "3";
  const lateEvening = new Date("2027-01-10T07:59:00Z"); // 23:59 in California
  const attempts = await Promise.allSettled(
    Array.from({ length: 10 }, () => reserveDailyCall(redisConnection, lateEvening))
  );
  assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 3);
  const refused = attempts.find((a) => a.status === "rejected") as PromiseRejectedResult;
  assert.equal(refused.reason.userMessage, "Today's free limit is reached, try again tomorrow");

  await reserveDailyCall(redisConnection, new Date("2027-01-10T08:01:00Z")); // 00:01
});

test("a limit that isn't a number falls back to the default instead of no limit", { skip }, async () => {
  const { redisConnection } = await import("../src/redis");
  process.env.GEMINI_DAILY_LIMIT = "lots";
  const attempts = await Promise.allSettled(
    Array.from({ length: 30 }, () => reserveDailyCall(redisConnection))
  );
  assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 15);
});

test("retries count towards the daily limit, and a job over it fails without calling", { skip }, async () => {
  process.env.GEMINI_DAILY_LIMIT = "2";
  let calls = 0;
  const worker = startPaperWorker(async () => {
    calls++;
    throw new RateLimitedError("slow down", 20);
  });
  const { body } = await call("POST", "/assignments", input);
  await until("the job fails", async () => (await reload(body.data._id)).status === "failed");
  await worker.close();
  assert.equal(calls, 2); // the third attempt was refused before reaching Gemini

  // The teacher is told why, until they try again.
  const path = `/assignments/${body.data._id}`;
  const why = "Today's free limit is reached, try again tomorrow";
  assert.equal((await call("GET", path)).body.data.failureReason, why);
  assert.equal((await call("POST", `${path}/regenerate`)).status, 202);
  assert.equal((await call("GET", path)).body.data.failureReason, undefined);
});
