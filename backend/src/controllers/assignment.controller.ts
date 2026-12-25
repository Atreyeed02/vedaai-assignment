import { randomUUID } from "crypto";
import { Request, Response } from "express";
import Assignment from "../models/Assignment";
import { claimForJob } from "../models/paperStore";
import { assignmentInputSchema } from "../ai/paperSchema";
import { enqueuePaper } from "../queues/paperQueue";

export const createAssignment = async (
  req: Request,
  res: Response
) => {
  const input = assignmentInputSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({
      success: false,
      message: input.error.issues
        .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
        .join("; "),
    });
    return;
  }

  try {
    // Random, because knowing a job id is enough to watch that job.
    const jobId = randomUUID();
    const assignment = await Assignment.create({ ...input.data, currentJobId: jobId });
    await enqueuePaper(assignment._id, jobId);

    res.status(201).json({
      success: true,
      data: assignment,
      jobId,
    });
  } catch (error) {
    console.error("Failed to create assignment:", error);
    res.status(500).json({
      success: false,
      message: "Failed to create assignment",
    });
  }
};

// Read from MongoDB, not the queue: the queue forgets finished jobs after a day.
export const getAssignment = async (req: Request, res: Response) => {
  try {
    const assignment = await Assignment.findById(req.params.id).lean();
    if (!assignment) {
      res.status(404).json({ success: false, message: "Assignment not found" });
      return;
    }
    res.json({
      success: true,
      data: {
        jobId: assignment.currentJobId,
        status: assignment.status,
        paper: assignment.generatedPaper,
        failureReason: assignment.failureReason,
      },
    });
  } catch (error) {
    console.error("Failed to load assignment:", error);
    res.status(500).json({ success: false, message: "Failed to load assignment" });
  }
};

export const regenerateAssignment = async (req: Request<{ id: string }>, res: Response) => {
  const { id } = req.params;
  try {
    const jobId = randomUUID();
    if (await claimForJob(id, jobId)) {
      await enqueuePaper(id, jobId);
      res.status(202).json({ success: true, jobId });
      return;
    }

    const assignment = await Assignment.findById(id).lean();
    if (!assignment) {
      res.status(404).json({ success: false, message: "Assignment not found" });
      return;
    }
    // The running job's id, so this page can follow it too.
    res.status(409).json({
      success: false,
      message: "This paper is already being generated",
      jobId: assignment.currentJobId,
    });
  } catch (error) {
    console.error("Failed to regenerate paper:", error);
    res.status(500).json({ success: false, message: "Failed to regenerate paper" });
  }
};
