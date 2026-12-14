import mongoose from "mongoose";
import { AuthSession, LoginAttempt } from "../models/session.js";
import { User } from "../models/user.js";

export async function connectDatabase(uri: string) {
  mongoose.set("bufferCommands", false);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  // Ensure the unique identity constraint and TTL indexes exist before serving.
  await Promise.all([User.init(), AuthSession.init(), LoginAttempt.init()]);
}
