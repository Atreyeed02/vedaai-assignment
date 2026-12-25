import "dotenv/config";

import connectDB from "./config/db";
import { startPaperWorker } from "./workers/paperWorker";

async function main() {
  await connectDB();
  const worker = startPaperWorker();
  process.once("SIGTERM", async () => {
    await worker.close();
    process.exit(0);
  });
}

main().catch((error) => {
  console.error("Failed to start the worker:", error);
  process.exit(1);
});
