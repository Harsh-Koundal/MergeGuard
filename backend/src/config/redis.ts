import { createClient, type RedisClientType } from "@redis/client";
import type { Config } from "./env.js";
import { digest } from "../utils/crypto.js";

export class RedisConnection {
  private readonly client;
  private degraded = false;

  constructor(private readonly config: Config) {
    if (!config.REDIS_URL) return;
    this.client = createClient({
      url: config.REDIS_URL,
      disableOfflineQueue: true,
      commandsQueueMaxLength: 512,
      commandOptions: { timeout: config.REDIS_COMMAND_TIMEOUT_MS, rejectInFlight: true },
      pingInterval: 10_000,
      socket: {
        connectTimeout: config.REDIS_CONNECT_TIMEOUT_MS,
        socketTimeout: 20_000,
        reconnectStrategy: (attempt) =>
          Math.min(5000, 100 * 2 ** Math.min(attempt, 6)) + Math.floor(Math.random() * 100),
      },
    });
    this.client.on("error", () => this.unavailable());
    this.client.on("ready", () => this.available());
  }

  private available() {
    if (this.degraded) console.info("Redis connection restored");
    this.degraded = false;
  }

  private unavailable() {
    // Connection errors may contain the supplied URL or ACL credentials.
    if (!this.degraded) console.warn("Redis unavailable. Using application fallbacks.");
    this.degraded = true;
  }

  async start() {
    const client = this.client;
    if (!client || client.isOpen) return;
    // Wait for the first attempt only. The client's retry loop runs independently.
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(deadline);
        client.off("ready", done);
        client.off("error", done);
        resolve();
      };
      const deadline = setTimeout(done, this.config.REDIS_CONNECT_TIMEOUT_MS);
      client.once("ready", done);
      client.once("error", done);
      void client.connect().catch(done);
    });
  }

  key(namespace: string, ...parts: string[]) {
    const id = digest(this.config.SESSION_SECRET, JSON.stringify([namespace, ...parts]));
    return [this.config.REDIS_PREFIX, this.config.NODE_ENV, "v1", namespace, id].join(":");
  }

  // Restrict this boundary to Redis commands. Loader and database errors must propagate.
  async run<T>(command: (client: RedisClientType) => Promise<T>): Promise<T | undefined> {
    if (!this.client?.isReady) return undefined;
    try {
      return await command(this.client);
    } catch {
      this.unavailable();
      return undefined;
    }
  }

  async health() {
    if (!this.client) return "disabled";
    if ((await this.run((client) => client.ping())) !== "PONG") return "down";
    this.available();
    return "up";
  }

  async close() {
    const client = this.client;
    if (!client?.isOpen) return;
    if (!client.isReady) return client.destroy();
    const force = setTimeout(() => client.destroy(), 1000);
    try {
      await client.close();
    } finally {
      clearTimeout(force);
    }
  }
}
