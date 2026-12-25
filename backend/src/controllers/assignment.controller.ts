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
    const assignment = await Assignment.create(input.data);
    const job = await enqueuePaper(String(assignment._id));

    res.status(201).json({
      success: true,
      data: assignment,
      jobId: job.id,
    });
  } catch (error) {
    console.error("Failed to create assignment:", error);
    res.status(500).json({
      success: false,
      message: "Failed to create assignment",
    });
  }
};

export const getAssignments = async (
  req: Request,
  res: Response
) => {
  try {
    const assignments = await Assignment.find().sort({
      createdAt: -1,
    });

    res.status(200).json({
      success: true,
      data: assignments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to fetch assignments",
    });
  }
};