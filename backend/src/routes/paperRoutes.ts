import { randomUUID } from "crypto";
import express from "express";

import { generationLimit } from "../middleware/generationLimit";
import Assignment from "../models/Assignment";
import { enqueuePaper, paperQueue } from "../queues/paperQueue";

const router = express.Router();

// BullMQ's job states, in the words the frontend shows.
const STATUS: Record<string, string> = {
  waiting: "queued",
  prioritized: "queued",
  active: "generating",
  delayed: "retrying", // jobs are only ever delayed by a retry's backoff
  completed: "completed",
  failed: "failed",
};

router.post("/regenerate", generationLimit, async (req, res) => {
  const previousId = req.body?.jobId;
  if (typeof previousId !== "string") {
    res.status(400).json({ success: false, message: "jobId is required" });
    return;
  }

  try {
    const previous = await paperQueue.getJob(previousId);
    if (!previous) {
      res.status(404).json({ success: false, message: "Job not found" });
      return;
    }
    const { assignmentId } = previous.data;
    const jobId = randomUUID();
    await Assignment.updateOne({ _id: assignmentId }, { currentJobId: jobId, status: "queued" });
    await enqueuePaper(assignmentId, jobId);
    res.json({ success: true, jobId });
  } catch (error) {
    console.error("Failed to regenerate paper:", error);
    res.status(500).json({ success: false, message: "Failed to regenerate paper" });
  }
});

router.get("/status/:jobId", async (req, res) => {
  try {
    const job = await paperQueue.getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ success: false, message: "Job not found" });
      return;
    }
    const state = await job.getState();
    res.json({
      success: true,
      status: STATUS[state] ?? "queued",
      paper: job.returnvalue?.paper,
    });
  } catch (error) {
    console.error("Failed to get job status:", error);
    res.status(500).json({ success: false, message: "Failed to get job status" });
  }
});

export default router;
