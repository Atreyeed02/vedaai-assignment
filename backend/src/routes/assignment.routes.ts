import express from "express";

import { generationLimit } from "../middleware/generationLimit";
import { createAssignment, getAssignment } from "../controllers/assignment.controller";

const router = express.Router();

router.post("/", generationLimit, createAssignment);
router.get("/:id", getAssignment);

export default router;