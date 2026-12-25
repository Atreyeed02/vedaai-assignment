import express from "express";
import cors from "cors";

import paperRoutes from "./routes/paperRoutes";
import assignmentRoutes from "./routes/assignment.routes";

const app = express();

// One proxy (Render) sits in front, so req.ip is the client, not the proxy.
app.set("trust proxy", 1);

app.use(cors());
app.use(express.json());

app.use("/api/paper", paperRoutes);
app.use("/api/assignments", assignmentRoutes);

export default app;