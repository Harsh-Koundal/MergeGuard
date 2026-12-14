import { Schema, model } from "mongoose";

const delivery = new Schema(
  {
    _id: { type: String, required: true },
    event: { type: String, required: true },
    leaseId: { type: String, required: true },
    state: { type: String, enum: ["PROCESSING", "SUCCEEDED", "FAILED"], required: true },
    attempts: { type: Number, required: true, default: 1 },
    startedAt: { type: Date, required: true },
    finishedAt: { type: Date, default: null },
    outcome: { type: String, default: null },
    errorCode: { type: String, default: null },
  },
  { versionKey: false },
);

export const WebhookDelivery = model("WebhookDelivery", delivery);
