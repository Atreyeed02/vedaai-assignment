import { Job, UnrecoverableError } from "bullmq";

import { PermanentGenerationError } from "../ai/generatePaper";
import type { Paper, PaperRequest } from "../ai/paperSchema";
import type { PaperEvent } from "../events/paperEvents";
import type { PaperJobData } from "../queues/paperQueue";

export type AssignmentUpdate = {
  status: PaperEvent["status"];
  generatedPaper?: Paper;
  failureReason?: string;
};

export type Deps = {
  load(assignmentId: string): Promise<PaperRequest | null>;
  /** False means the job may not save: a newer one took over, or it already completed. */
  save(assignmentId: string, jobId: string, update: AssignmentUpdate): Promise<boolean>;
  generate(request: PaperRequest): Promise<Paper>;
  publish(event: PaperEvent): Promise<void>;
};

/**
 * Saves a job's progress, then tells the browsers watching it. Returns false if
 * the job may no longer save. Publishing is best effort: the page reads MongoDB
 * when it loads, so a lost message must not make us redo, and repay for, a paper.
 */
export async function report(job: Job<PaperJobData>, deps: Pick<Deps, "save" | "publish">, update: AssignmentUpdate) {
  const { assignmentId } = job.data;
  const jobId = String(job.id);
  if (!(await deps.save(assignmentId, jobId, update))) return false;
  try {
    const { status, generatedPaper: paper, failureReason } = update;
    await deps.publish({ jobId, assignmentId, status, paper, failureReason });
  } catch (error) {
    console.error(`Job ${jobId}: could not publish "${update.status}"`, error);
  }
  return true;
}

/** One attempt at one job. Throwing tells BullMQ to retry, or to give up. */
export async function processPaperJob(job: Job<PaperJobData>, deps: Deps) {
  try {
    const request = await deps.load(job.data.assignmentId);
    if (!request) throw new PermanentGenerationError("Assignment not found");

    // Stops an outdated or already completed job before it pays for a paper.
    if (!(await report(job, deps, { status: "generating" }))) return;

    const paper = await deps.generate(request);
    await report(job, deps, { status: "completed", generatedPaper: paper });
  } catch (error) {
    const permanent = error instanceof PermanentGenerationError;
    // attemptsMade counts finished attempts, so it excludes this one.
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
    const status = permanent || lastAttempt ? "failed" : "retrying";

    console.error(`Job ${job.id}, attempt ${job.attemptsMade + 1}: ${status}`, error);
    try {
      const failureReason = permanent ? error.userMessage : undefined;
      await report(job, deps, failureReason ? { status, failureReason } : { status });
    } catch (reportError) {
      // Must not replace the original error, which decides the retry.
      console.error(`Job ${job.id}: could not record "${status}"`, reportError);
    }

    if (permanent) throw new UnrecoverableError((error as Error).message);
    throw error;
  }
}
