import express from "express";

import { generationLimit } from "../middleware/generationLimit";
import {
  createAssignment,
  getAssignment,
  regenerateAssignment,
} from "../controllers/assignment.controller";

const router = express.Router();

router.post("/", generationLimit, createAssignment);
router.get("/:id", getAssignment);
router.post("/:id/regenerate", generationLimit, regenerateAssignment);

export default router;