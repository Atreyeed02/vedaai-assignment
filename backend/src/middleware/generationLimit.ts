import { rateLimit } from "express-rate-limit";

// The demo has no login and every generation costs money, so cap it per
// client. Counts live in this process's memory, so they reset on a restart.
export const generationLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  skipFailedRequests: true, // a rejected form should not use up the quota
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many papers requested. Try again in an hour." },
});
