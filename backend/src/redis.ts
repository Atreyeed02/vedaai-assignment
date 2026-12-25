import IORedis from "ioredis";

export const redisConnection = new IORedis(
  process.env.REDIS_URL as string,
  {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  }
);

// Fails at once when Redis is down. The connection above waits for Redis to
// come back, which is right for a worker but would hang a web request.
export const failFastRedis = redisConnection.duplicate({ enableOfflineQueue: false, maxRetriesPerRequest: 1 });
failFastRedis.on("error", (error) => console.error("Redis error:", error.message));
