import type { AssignmentUpdate } from "../workers/processPaperJob";
import Assignment from "./Assignment";

/**
 * Saves a job's progress, but only while it is the assignment's current job.
 * The check and the write are one MongoDB operation, so a newer job can't slip
 * in between them. "completed" is final for a job, so if BullMQ reruns one that
 * already saved its paper, it can't start over. Returns false if nothing was saved.
 */
export async function saveForJob(
  assignmentId: string,
  jobId: string,
  update: AssignmentUpdate
): Promise<boolean> {
  const { matchedCount } = await Assignment.updateOne(
    { _id: assignmentId, currentJobId: jobId, status: { $ne: "completed" } },
    { $set: update }
  );
  return matchedCount === 1;
}

// A job reports at every step and one Gemini call is cut off after 2 minutes
// and a retry waits at most 5, so 10 silent minutes means the job is lost, or still waiting for a worker.
const STUCK_AFTER_MS = 10 * 60 * 1000;

/**
 * Makes jobId the assignment's current job, unless one is already running.
 * One MongoDB operation, so of several simultaneous requests only one gets true.
 */
export async function claimForJob(assignmentId: string, jobId: string): Promise<boolean> {
  const { matchedCount } = await Assignment.updateOne(
    {
      _id: assignmentId,
      $or: [
        { status: { $in: ["completed", "failed"] } },
        { updatedAt: { $lt: new Date(Date.now() - STUCK_AFTER_MS) } },
      ],
    },
    { $set: { currentJobId: jobId, status: "queued" }, $unset: { failureReason: 1 } }
  );
  return matchedCount === 1;
}
