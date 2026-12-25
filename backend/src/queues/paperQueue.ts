import { randomUUID } from "crypto";
import { JobsOptions, Queue } from "bullmq";

import { redisConnection } from "../redis";

export const QUEUE_NAME = "paper-generation";

export type PaperJobData = { assignmentId: string };

export const JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: "exponential", delay: 2000 }, // waits 2s, then 4s
  removeOnComplete: { age: 24 * 3600 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

export const paperQueue = new Queue<PaperJobData>(QUEUE_NAME, {
  connection: redisConnection,
});

export function enqueuePaper(assignmentId: string) {
  // A random id, because knowing a job id is enough to read its paper.
  return paperQueue.add(
    "generate-paper",
    { assignmentId },
    { ...JOB_OPTIONS, jobId: randomUUID() }
  );
}
