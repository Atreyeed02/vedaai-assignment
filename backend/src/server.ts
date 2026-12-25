import "dotenv/config"; // first: other modules read process.env as they load
import http from "http";

import app from "./app";
import connectDB from "./config/db";
import { redisConnection } from "./redis";
import { initSocket } from "./socket";
import { startPaperWorker } from "./workers/paperWorker";

const PORT = process.env.PORT || 5000;

async function main() {
  await connectDB();

  const server = http.createServer(app);
  await initSocket(server, redisConnection.duplicate());

  // One process by default, which suits a single free instance. Set
  // RUN_WORKER=false here and run `npm run worker` to split them.
  if (process.env.RUN_WORKER !== "false") {
    const worker = startPaperWorker();
    process.once("SIGTERM", async () => {
      await worker.close(); // let a running job finish
      process.exit(0);
    });
  }

  server.listen(PORT, () => console.log(`Server running on ${PORT}`));
}

main().catch((error) => {
  console.error("Failed to start:", error);
  process.exit(1);
});
