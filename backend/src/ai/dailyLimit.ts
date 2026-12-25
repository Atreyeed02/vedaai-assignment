import type IORedis from "ioredis";

import { DAILY_LIMIT_MESSAGE, PermanentGenerationError } from "./generatePaper";

const DEFAULT_LIMIT = 15;

function dailyLimit(): number {
  const limit = Number(process.env.GEMINI_DAILY_LIMIT || DEFAULT_LIMIT);
  // A typo must not switch the limit off.
  return Number.isInteger(limit) && limit >= 0 ? limit : DEFAULT_LIMIT;
}

// Google's daily quota resets at midnight Pacific time. en-CA gives YYYY-MM-DD.
const pacificDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" });

/**
 * Call before every Gemini request. All visitors share one free quota, so the
 * count is for the whole site. It is in Redis, so it survives restarts and is
 * shared by every worker. INCR adds one and returns the new total in a single
 * step, so simultaneous calls each get their own number and can't slip past.
 */
export async function reserveDailyCall(redis: IORedis, now = new Date()): Promise<void> {
  const key = `gemini-calls:${pacificDate.format(now)}`;
  const calls = await redis.incr(key);
  if (calls === 1) await redis.expire(key, 2 * 24 * 3600);

  const limit = dailyLimit();
  if (calls > limit) {
    throw new PermanentGenerationError(`Our daily limit of ${limit} Gemini calls is used up`, DAILY_LIMIT_MESSAGE);
  }
}
