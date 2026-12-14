import { Schema, model } from "mongoose";

const organizationSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  slug: { type: String, required: true, unique: true, maxlength: 63 },
  description: { type: String, default: "", maxlength: 500 },
  logoUrl: { type: String, default: null },
  githubOrganization: { type: String, default: null },
  ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  revision: { type: Number, default: 1 },
}, { timestamps: true, versionKey: false });

export const Organization = model("Organization", organizationSchema);
