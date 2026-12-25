import assert from "node:assert/strict";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";

import {
  generatePaper,
  InvalidPaperError,
  LLMClient,
  PermanentGenerationError,
} from "../src/ai/generatePaper";
import { assignmentInputSchema } from "../src/ai/paperSchema";
import Assignment from "../src/models/Assignment";
import { goodPaper, request } from "./support";

function fakeLLM(text: string, stop_reason = "end_turn"): LLMClient {
  return {
    messages: { create: async () => ({ stop_reason, content: [{ type: "text", text }] }) as never },
  };
}
const failingLLM = (error: unknown): LLMClient => ({
  messages: { create: async () => Promise.reject(error) },
});

test("a paper matching the request is returned", async () => {
  const paper = await generatePaper(request, fakeLLM(JSON.stringify(goodPaper())));
  assert.deepEqual(paper, goodPaper());
});

test("unusable responses are InvalidPaperError, so the job retries", async () => {
  const missing = goodPaper();
  missing.sections[0].questions.pop();
  const wrongMarks = goodPaper();
  wrongMarks.sections[1].questions[0].marks = 99;
  const noOptions = goodPaper();
  noOptions.sections[0].questions[0].options = [];

  for (const text of ["Sure! Here is", "{}", ...[missing, wrongMarks, noOptions].map((p) => JSON.stringify(p))]) {
    await assert.rejects(generatePaper(request, fakeLLM(text)), InvalidPaperError);
  }
  await assert.rejects(generatePaper(request, fakeLLM("{", "max_tokens")), InvalidPaperError);
});

test("a bad key is permanent; rate limits and outages are not", async () => {
  const apiError = (status: number) =>
    Anthropic.APIError.generate(status, { error: {} }, "x", new Headers());
  await assert.rejects(generatePaper(request, failingLLM(apiError(401))), PermanentGenerationError);
  for (const status of [429, 500, 529]) {
    await assert.rejects(
      generatePaper(request, failingLLM(apiError(status))),
      (e) => !(e instanceof PermanentGenerationError)
    );
  }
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
