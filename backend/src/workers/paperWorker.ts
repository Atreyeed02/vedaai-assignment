import { Worker, WorkerOptions } from "bullmq";

import { reserveDailyCall } from "../ai/dailyLimit";
import { generatePaper } from "../ai/generatePaper";
import type { PaperRequest } from "../ai/paperSchema";
import { publishPaperEvent } from "../events/paperEvents";
import Assignment from "../models/Assignment";
import { saveForJob } from "../models/paperStore";
import { PaperJobData, QUEUE_NAME, retryDelay } from "../queues/paperQueue";
import { redisConnection } from "../redis";
import { Deps, processPaperJob, report } from "./processPaperJob";

/** The arguments are for tests: a fake generator, and shorter crash timings. */
export function startPaperWorker(
  generate: Deps["generate"] = (request) => generatePaper(request),
  options: Partial<WorkerOptions> = {}
) {
  const deps: Deps = {
    // questionTypes were validated by assignmentInputSchema when saved
    load: async (id) => (await Assignment.findById(id).lean()) as PaperRequest | null,
    save: saveForJob,
    // Counted here, so every attempt counts, whether or not it succeeds.
    generate: async (request) => {
      await reserveDailyCall(redisConnection);
      return generate(request);
    },
    publish: (event) => publishPaperEvent(redisConnection, event),
  };
  const worker = new Worker<PaperJobData>(QUEUE_NAME, (job) => processPaperJob(job, deps), {
    connection: redisConnection,
    concurrency: 2,
    settings: { backoffStrategy: retryDelay },
    ...options,
  });

  // If a worker dies mid-job, BullMQ reruns the job once and then fails it here,
  // without calling processPaperJob, so this is the only place to record it.
  worker.on("failed", (job) => {
    if (!job?.finishedOn) return; // it will be retried
    report(job, deps, { status: "failed" }).catch((error) =>
      console.error(`Job ${job.id}: could not record "failed"`, error)
    );
  });
  worker.on("error", (error) => console.error("Worker error:", error));
  console.log("Paper worker started");
  return worker;
}
