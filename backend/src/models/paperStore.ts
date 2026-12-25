import type { AssignmentUpdate } from "../workers/processPaperJob";
import Assignment from "./Assignment";

/**
 * Saves a job's progress, but only while it is the assignment's current job.
 * The check and the write are one MongoDB operation, so a newer job can't slip
 * in between them. Returns false if nothing was saved.
 */
export async function saveForJob(
  assignmentId: string,
  jobId: string,
  update: AssignmentUpdate
): Promise<boolean> {
  const { matchedCount } = await Assignment.updateOne(
    { _id: assignmentId, currentJobId: jobId },
    { $set: update }
  );
  return matchedCount === 1;
}
