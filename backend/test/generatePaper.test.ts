import assert from "node:assert/strict";
import { createServer, IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { inspect } from "node:util";

import {
  createGemini,
  Gemini,
  generatePaper,
  InvalidPaperError,
  PermanentGenerationError,
  RateLimitedError,
} from "../src/ai/generatePaper";
import { assignmentInputSchema } from "../src/ai/paperSchema";
import Assignment from "../src/models/Assignment";
import { goodPaper, request } from "./support";

type Reply = Awaited<ReturnType<Gemini["interactions"]["create"]>>;
const answering = (reply: Reply): Gemini => ({ interactions: { create: async () => reply } });
const saying = (output_text: string) => answering({ status: "completed", output_text });
const failing = (status: number | undefined, code?: string, headers?: Headers): Gemini => ({
  interactions: {
    create: async () => {
      throw Object.assign(new Error("from Google"), { status, body: JSON.stringify({ error: { code } }), headers });
    },
  },
});

/** Resolves to the error, so tests can look at its kind and its details. */
const errorFrom = (gemini: Gemini) =>
  generatePaper(request, gemini).then(
    () => assert.fail("expected an error"),
    (error) => error
  );

test("a paper matching the request is returned", async () => {
  const paper = await generatePaper(request, saying(JSON.stringify(goodPaper())));
  assert.deepEqual(paper, goodPaper());
});

test("cut-off or invalid output is InvalidPaperError, so the job retries", async () => {
  const missing = goodPaper();
  missing.sections[0].questions.pop();
  const wrongMarks = goodPaper();
  wrongMarks.sections[1].questions[0].marks = 99;
  const noOptions = goodPaper();
  noOptions.sections[0].questions[0].options = [];

  for (const text of ["Sure! Here is", "", "{}", ...[missing, wrongMarks, noOptions].map((p) => JSON.stringify(p))]) {
    assert.ok((await errorFrom(saying(text))) instanceof InvalidPaperError, text);
  }
  for (const status of ["incomplete", "requires_continuation"]) {
    const cutOff = answering({ status, output_text: JSON.stringify(goodPaper()) });
    assert.ok((await errorFrom(cutOff)) instanceof InvalidPaperError, status);
  }
});

test("a repeated question or a repeated option makes a paper invalid", async () => {
  const sameQuestion = goodPaper();
  sameQuestion.sections[0].questions[1] = { question: " mcq  1 ", options: ["d", "c", "b", "a"], marks: 1 };
  const sameOption = goodPaper();
  sameOption.sections[0].questions[0].options = ["5", "6", "7", " 5"];
  for (const paper of [sameQuestion, sameOption]) {
    const error = await errorFrom(saying(JSON.stringify(paper)));
    assert.ok(error instanceof InvalidPaperError);
    assert.match(error.message, /repeat/);
  }

  // The same words with other options is a different question.
  const sameStem = goodPaper();
  sameStem.sections[0].questions[1] = { question: "MCQ 1", options: ["e", "f", "g", "h"], marks: 1 };
  assert.deepEqual(await generatePaper(request, saying(JSON.stringify(sameStem))), sameStem);
});

test("a bad key, a bad request and blocked content fail at once", async () => {
  for (const [status, code] of [
    [401, "authentication"],
    [400, "invalid_request"],
    [402, "payment_required"],
    [403, "permission_denied"],
    [404, "model_not_found"],
    [501, "unimplemented"],
  ] as const) {
    assert.ok((await errorFrom(failing(status, code))) instanceof PermanentGenerationError, code);
  }
  for (const code of ["safety", "prohibited_content", "blocklist", "recitation", "content_blocked"]) {
    // Google may report a block as an HTTP error or inside a normal answer.
    assert.ok((await errorFrom(failing(500, code))) instanceof PermanentGenerationError, code);
    const blocked = answering({ status: "failed", errors: [{ code }] });
    assert.ok((await errorFrom(blocked)) instanceof PermanentGenerationError, code);
  }
});

test("timeouts, lost connections and server errors are retried", async () => {
  const gemini = [
    failing(undefined), // no HTTP answer at all
    failing(408),
    failing(500, "api_error"),
    failing(503, "service_unavailable"),
    failing(504, "deadline_exceeded"),
    answering({ status: "failed", errors: [{ code: "api_error" }] }),
  ];
  for (const g of gemini) assert.ok(!((await errorFrom(g)) instanceof PermanentGenerationError));
});

test("a per-minute limit waits as long as Google says, or a minute", async () => {
  const wait = async (headers?: Headers, code = "rate_limit_exceeded") => {
    const error = await errorFrom(failing(429, code, headers));
    assert.ok(error instanceof RateLimitedError);
    return error.retryAfterMs;
  };
  assert.equal(await wait(new Headers({ "retry-after": "37" })), 37_000);
  assert.equal(await wait(new Headers({ "retry-after-ms": "1500" })), 1500);
  assert.equal(await wait(), 60_000);
  assert.equal(await wait(undefined, "too_many_requests"), 60_000);
  // Longer than this and Regenerate would treat the job as stuck.
  assert.equal(await wait(new Headers({ "retry-after": "86400" })), 5 * 60_000);
});

test("a used-up daily quota fails at once with a message for the teacher", async () => {
  const error = await errorFrom(failing(429, "quota_exceeded"));
  assert.ok(error instanceof PermanentGenerationError);
  assert.equal(error.userMessage, "Today's free limit is reached, try again tomorrow");
});

// The real Google SDK, talking to a local stand-in for Google.
async function withFakeGoogle(
  status: number,
  body: unknown,
  check: (gemini: Gemini, requests: { url: string; headers: IncomingMessage["headers"]; body: any }[]) => Promise<void>,
  headers: Record<string, string> = { "retry-after-ms": "1" }
) {
  const requests: { url: string; headers: IncomingMessage["headers"]; body: any }[] = [];
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    requests.push({ url: req.url!, headers: req.headers, body: JSON.parse(text) });
    if (status === 0) return; // never answers
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  try {
    await check(createGemini("SECRET-KEY", url), requests);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("the SDK sends one request, with the key only in a header and storage off", async () => {
  const answer = {
    id: "1",
    status: "completed",
    steps: [{ type: "model_output", content: [{ type: "text", text: JSON.stringify(goodPaper()) }] }],
  };
  await withFakeGoogle(200, answer, async (gemini, requests) => {
    assert.deepEqual(await generatePaper(request, gemini), goodPaper());
    assert.equal(requests.length, 1);
    const [sent] = requests;
    assert.equal(sent.headers["x-goog-api-key"], "SECRET-KEY");
    assert.ok(!sent.url.includes("SECRET-KEY"));
    assert.equal(sent.body.store, false);
    assert.equal(sent.body.response_format.mime_type, "application/json");
    assert.equal(sent.body.response_format.schema.type, "object");
  });
});

test("the SDK never retries or continues by itself, so every call is counted", async () => {
  for (const status of [429, 500, 503]) {
    await withFakeGoogle(status, { error: { code: "service_unavailable" } }, async (gemini, requests) => {
      await errorFrom(gemini);
      assert.equal(requests.length, 1, `HTTP ${status}`);
    });
  }
  const unfinished = { id: "1", status: "requires_continuation", continuation_token: "more", steps: [] };
  await withFakeGoogle(200, unfinished, async (gemini, requests) => {
    assert.ok((await errorFrom(gemini)) instanceof InvalidPaperError);
    assert.equal(requests.length, 1);
  });
});

test("the key never appears in an error, even if Google repeats it", async () => {
  const body = { error: { code: "authentication", message: "Bad key SECRET-KEY" } };
  await withFakeGoogle(401, body, async (gemini) => {
    const error = await errorFrom(gemini);
    assert.ok(error instanceof PermanentGenerationError);
    // what console.error prints, at any depth
    assert.ok(!inspect(error, { depth: Infinity, showHidden: true }).includes("SECRET-KEY"));
  });
});

test("a silent Gemini times out and is retried", async () => {
  await withFakeGoogle(0, null, async (gemini, requests) => {
    const started = Date.now();
    const error = await generatePaper(request, gemini, 300).catch((e) => e);
    assert.ok(error instanceof Error && !(error instanceof PermanentGenerationError));
    assert.ok(Date.now() - started < 3000);
    assert.equal(requests.length, 1);
  });
});

test("oversized and malformed requests are refused before queueing", () => {
  const base = { ...request, dueDate: "2027-01-10" };
  assert.ok(assignmentInputSchema.safeParse(base).success);
  const row = { type: "Essay", count: 50, marks: 1 };
  assert.ok(!assignmentInputSchema.safeParse({ ...base, questionTypes: [row, row] }).success);
  assert.ok(!assignmentInputSchema.safeParse({ ...base, title: " " }).success);
});

test("the model keeps status and generatedPaper", () => {
  const doc = new Assignment({ ...request, dueDate: new Date(), status: "completed", generatedPaper: goodPaper() });
  assert.equal(doc.get("status"), "completed");
  assert.deepEqual(doc.get("generatedPaper"), goodPaper());
});

// Google sometimes answers in its older format: a list, with the facts in "details".
const olderFormat = (code: number, status: string, details: object[]) => [
  { error: { code, status, message: "...", details } },
];
const quota = (quotaId: string, retryDelay: string) =>
  olderFormat(429, "RESOURCE_EXHAUSTED", [
    { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId }] },
    { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay },
  ]);

test("Google's older error format is understood too", async () => {
  // A used-up day also comes with a short retryDelay, which must be ignored.
  await withFakeGoogle(429, quota("GenerateRequestsPerDayPerProjectPerModel-FreeTier", "34s"), async (gemini) => {
    const error = await errorFrom(gemini);
    assert.ok(error instanceof PermanentGenerationError);
    assert.equal(error.userMessage, "Today's free limit is reached, try again tomorrow");
  });
  await withFakeGoogle(429, { error: { code: "quota_exceeded" } }, async (gemini) => {
    assert.ok((await errorFrom(gemini)) instanceof PermanentGenerationError); // the newer one
  });
  const badKey = olderFormat(400, "INVALID_ARGUMENT", [{ reason: "API_KEY_INVALID" }]);
  await withFakeGoogle(400, badKey, async (gemini) => {
    const error = await errorFrom(gemini);
    assert.ok(error instanceof PermanentGenerationError);
    assert.match(error.message, /API_KEY_INVALID/); // so the log says what is wrong
  });
});

test("the older format's per-minute limit gives the wait as text", async () => {
  await withFakeGoogle(429, quota("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "34.5s"), async (gemini) => {
    const error = await errorFrom(gemini);
    assert.ok(error instanceof RateLimitedError);
    assert.equal(error.retryAfterMs, 34_500);
  }, {});
});
