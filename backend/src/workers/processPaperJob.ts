import { Job, UnrecoverableError } from "bullmq";

import { PermanentGenerationError } from "../ai/generatePaper";
import type { Paper, PaperRequest } from "../ai/paperSchema";
import type { PaperEvent } from "../events/paperEvents";
import type { PaperJobData } from "../queues/paperQueue";

export type AssignmentUpdate = {
  status: PaperEvent["status"];
  generatedPaper?: Paper;
};

export type Deps = {
  load(assignmentId: string): Promise<PaperRequest | null>;
  save(assignmentId: string, update: AssignmentUpdate): Promise<void>;
  generate(request: PaperRequest): Promise<Paper>;
  publish(event: PaperEvent): Promise<void>;
};

/** One attempt at one job. Throwing tells BullMQ to retry, or to give up. */
export async function processPaperJob(job: Job<PaperJobData>, deps: Deps) {
  const { assignmentId } = job.data;
  const event = { jobId: String(job.id), assignmentId };

  try {
    const request = await deps.load(assignmentId);
    if (!request) throw new PermanentGenerationError("Assignment not found");

    await deps.save(assignmentId, { status: "generating" });
    await deps.publish({ ...event, status: "generating" });

    const paper = await deps.generate(request);

    await deps.save(assignmentId, { status: "completed", generatedPaper: paper });
    await deps.publish({ ...event, status: "completed", paper });
    return { paper };
  } catch (error) {
    const permanent = error instanceof PermanentGenerationError;
    // attemptsMade counts finished attempts, so it excludes this one.
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const status = permanent || lastAttempt ? "failed" : "retrying";

    console.error(`Job ${job.id}, attempt ${job.attemptsMade + 1}: ${status}`, error);
    try {
      await deps.save(assignmentId, { status });
      await deps.publish({ ...event, status });
    } catch (reportError) {
      // Must not replace the original error, which decides the retry.
      console.error(`Job ${job.id}: could not record "${status}"`, reportError);
    }

    if (permanent) throw new UnrecoverableError((error as Error).message);
    throw error;
  }
}
