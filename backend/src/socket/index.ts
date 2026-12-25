import type { Server as HttpServer } from "http";
import type IORedis from "ioredis";
import { Server } from "socket.io";

import { onPaperEvent } from "../events/paperEvents";

const room = (jobId: string) => `job:${jobId}`;

export async function initSocket(server: HttpServer, subscriber: IORedis) {
  const io = new Server(server, {
    cors: { origin: "*", methods: ["GET", "POST"] },
  });

  io.on("connection", (socket) => {
    // Each browser hears about its own job, not everyone's.
    socket.on("watch-job", async (jobId: unknown, ack?: unknown) => {
      if (typeof jobId !== "string" || jobId.length > 100) return;
      await socket.join(room(jobId));
      if (typeof ack === "function") ack();
    });
  });

  await onPaperEvent(subscriber, (event) => {
    io.to(room(event.jobId)).emit("paper-status", event);
  });
  return io;
}
