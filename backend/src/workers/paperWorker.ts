import { Worker, WorkerOptions } from "bullmq";

import { generatePaper } from "../ai/generatePaper";
import type { PaperRequest } from "../ai/paperSchema";
import { publishPaperEvent } from "../events/paperEvents";
import Assignment from "../models/Assignment";
import { saveForJob } from "../models/paperStore";
import { PaperJobData, QUEUE_NAME } from "../queues/paperQueue";
import { redisConnection } from "../redis";
import { Deps, processPaperJob } from "./processPaperJob";

/** The arguments are for tests: a fake generator, and shorter crash timings. */
export function startPaperWorker(
  generate: Deps["generate"] = (request) => generatePaper(request),
  options: Partial<WorkerOptions> = {}
) {
  const worker = new Worker<PaperJobData>(
    QUEUE_NAME,
    (job) =>
      processPaperJob(job, {
        // questionTypes were validated by assignmentInputSchema when saved
        load: async (id) =>
          (await Assignment.findById(id).lean()) as PaperRequest | null,
        save: saveForJob,
        generate,
        publish: (event) => publishPaperEvent(redisConnection, event),
      }),
    { connection: redisConnection, concurrency: 2, ...options }
  );
  worker.on("error", (error) => console.error("Worker error:", error));
  console.log("Paper worker started");
  return worker;
}
