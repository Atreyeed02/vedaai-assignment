import { JobsOptions, Queue } from "bullmq";

import { saveForJob } from "../models/paperStore";
import { redisConnection } from "../redis";

export const QUEUE_NAME = "paper-generation";

export type PaperJobData = { assignmentId: string };

export const JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: "exponential", delay: 2000 }, // waits 2s, then 4s
  removeOnComplete: { age: 24 * 3600 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

// Fails at once when Redis is down. The shared connection waits for Redis to
// come back, which is right for a worker but would hang a web request.
export const paperQueue = new Queue<PaperJobData>(QUEUE_NAME, {
  connection: redisConnection.duplicate({ enableOfflineQueue: false, maxRetriesPerRequest: 1 }),
});
paperQueue.on("error", (error) => console.error("Queue error:", error.message));

export async function enqueuePaper(assignmentId: string, jobId: string) {
  try {
    await paperQueue.add("generate-paper", { assignmentId }, { ...JOB_OPTIONS, jobId });
  } catch (error) {
    // Otherwise the assignment would say "queued" forever, with no job.
    await saveForJob(assignmentId, jobId, { status: "failed" });
    throw error;
  }
}
