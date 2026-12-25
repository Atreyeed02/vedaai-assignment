import { Worker } from "bullmq";

import { generatePaper } from "../ai/generatePaper";
import type { PaperRequest } from "../ai/paperSchema";
import { publishPaperEvent } from "../events/paperEvents";
import Assignment from "../models/Assignment";
import { PaperJobData, QUEUE_NAME } from "../queues/paperQueue";
import { redisConnection } from "../redis";
import { processPaperJob } from "./processPaperJob";

export function startPaperWorker() {
  const worker = new Worker<PaperJobData>(
    QUEUE_NAME,
    (job) =>
      processPaperJob(job, {
        // questionTypes were validated by assignmentInputSchema when saved
        load: async (id) =>
          (await Assignment.findById(id).lean()) as PaperRequest | null,
        save: async (id, update) => {
          await Assignment.findByIdAndUpdate(id, update);
        },
        generate: (request) => generatePaper(request),
        publish: (event) => publishPaperEvent(redisConnection, event),
      }),
    { connection: redisConnection, concurrency: 2 }
  );
  worker.on("error", (error) => console.error("Worker error:", error));
  console.log("Paper worker started");
  return worker;
}
