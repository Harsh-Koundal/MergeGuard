import mongoose from "mongoose";
import { createApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { connectDatabase } from "./database/mongo.js";

const config = loadConfig();
try {
  await connectDatabase(config.MONGODB_URI);
  const server = createApp(config).listen(config.PORT, "127.0.0.1", (error) => {
    if (error) {
      console.error("Could not listen on port " + config.PORT);
      process.exitCode = 1;
      void mongoose.disconnect();
      return;
    }
    console.info("MergeGuard listening on " + config.BACKEND_URL);
  });
  function shutdown() {
    server.close(() => void mongoose.disconnect());
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} catch {
  console.error("Startup failed. Check MongoDB connectivity and index permissions.");
  await mongoose.disconnect();
  process.exitCode = 1;
}
