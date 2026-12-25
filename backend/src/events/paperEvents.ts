import type IORedis from "ioredis";

import type { Paper } from "../ai/paperSchema";

export type PaperEvent = {
  jobId: string;
  assignmentId: string;
  status: "generating" | "retrying" | "completed" | "failed";
  paper?: Paper;
  failureReason?: string;
};

const CHANNEL = "paper-status";

/**
 * The worker may run in a different process from the server holding the
 * browser's socket, so it publishes to Redis and every server listens.
 */
export async function publishPaperEvent(redis: IORedis, event: PaperEvent) {
  await redis.publish(CHANNEL, JSON.stringify(event));
}

/** `subscriber` must be its own connection: a subscribed one can't run other commands. */
export async function onPaperEvent(
  subscriber: IORedis,
  handle: (event: PaperEvent) => void
) {
  subscriber.on("message", (channel, message) => {
    if (channel === CHANNEL) handle(JSON.parse(message) as PaperEvent);
  });
  await subscriber.subscribe(CHANNEL);
}
