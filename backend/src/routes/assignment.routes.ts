import express from "express";

import { generationLimit } from "../middleware/generationLimit";
import {
  createAssignment,
  getAssignments,
} from "../controllers/assignment.controller";

const router = express.Router();

router.post("/", generationLimit, createAssignment);
router.get("/", getAssignments);

export default router;