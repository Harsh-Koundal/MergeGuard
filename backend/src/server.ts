import mongoose from "mongoose";
import { createApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { connectDatabase } from "./database/mongo.js";
import { RedisConnection } from "./config/redis.js";

const config = loadConfig();
const redis = new RedisConnection(config);
async function disconnect() {
  await Promise.allSettled([redis.close(), mongoose.disconnect()]);
}
try {
  await connectDatabase(config.MONGODB_URI);
  await redis.start();
  const server = createApp(config, fetch, redis).listen(
    config.PORT,
    config.HOST,
    (error) => {
      if (error) {
        console.error("Could not listen on port " + config.PORT);
        process.exitCode = 1;
        void disconnect();
        return;
      }
      console.info("MergeGuard listening on " + config.BACKEND_URL);
    },
  );
  function shutdown() {
    server.close(() => void disconnect());
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} catch {
  console.error("Startup failed. Check MongoDB connectivity and index permissions.");
  await disconnect();
  process.exitCode = 1;
}
