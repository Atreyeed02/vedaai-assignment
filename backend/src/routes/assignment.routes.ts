import express from "express";

import { generationLimit } from "../middleware/generationLimit";
import { createAssignment } from "../controllers/assignment.controller";

const router = express.Router();

router.post("/", generationLimit, createAssignment);

export default router;