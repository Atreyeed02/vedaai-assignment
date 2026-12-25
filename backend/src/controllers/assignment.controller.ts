import { randomUUID } from "crypto";
import { Request, Response } from "express";
import Assignment from "../models/Assignment";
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
      data: { status: assignment.status, paper: assignment.generatedPaper },
    });
  } catch (error) {
    console.error("Failed to load assignment:", error);
    res.status(500).json({ success: false, message: "Failed to load assignment" });
  }
};
