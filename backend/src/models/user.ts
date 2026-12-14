import { Schema, model } from "mongoose";

const userSchema = new Schema(
  {
    githubId: { type: String, required: true, unique: true, immutable: true },
    username: { type: String, required: true },
    avatarUrl: { type: String, required: true },
    profileUrl: { type: String, required: true },
  },
  { timestamps: true },
);

export const usernameCollation = { locale: "en", strength: 2 };
userSchema.index({username:1}, {collation:usernameCollation});
export const User = model("User", userSchema);
