import { rateLimit, type Options, type Store } from "express-rate-limit";

import { failFastRedis } from "../redis";

const HOUR = 60 * 60 * 1000;

/**
 * Keeps each client's count in Redis, so it survives a restart and is shared by
 * every server. multi() runs its commands as one step, so simultaneous requests
 * can't both read the same count, and a count can never be left without an expiry.
 */
export class RedisStore implements Store {
  private windowMs = HOUR;

  init({ windowMs }: Options) {
    this.windowMs = windowMs;
  }

  private async add(client: string, amount: number) {
    const key = `papers-by-client:${client}`;
    const results = await failFastRedis
      .multi()
      .set(key, 0, "PX", this.windowMs, "NX") // only if there is no count yet
      .incrby(key, amount)
      .pttl(key)
      .exec();
    const [, hits, msLeft] = results!.map(([error, value]) => {
      if (error) throw error;
      return Number(value);
    });
    return { totalHits: hits, resetTime: new Date(Date.now() + msLeft) };
  }

  increment(client: string) {
    return this.add(client, 1);
  }

  async decrement(client: string) {
    await this.add(client, -1);
  }

  async resetKey(client: string) {
    await failFastRedis.del(`papers-by-client:${client}`);
  }
}

// There is no login and all visitors share one free quota, so cap each client.
export const generationLimit = rateLimit({
  windowMs: HOUR,
  limit: 10,
  store: new RedisStore(),
  // Without Redis no job can be queued either, so letting the request through
  // costs nothing, and the controller answers with a clear error.
  passOnStoreError: true,
  skipFailedRequests: true, // a rejected form should not use up the quota
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many papers requested. Try again in an hour." },
});
