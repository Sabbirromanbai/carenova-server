import mongoose, { Schema, Document } from "mongoose";

export interface ISupportTicket extends Document {
  name: string;
  email: string;
  subject: string;
  message: string;
  status: "open" | "closed";
  createdAt: Date;
}

const supportTicketSchema = new Schema<ISupportTicket>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true },
    subject: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    status: { type: String, enum: ["open", "closed"], default: "open" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

export const SupportTicket = mongoose.model<ISupportTicket>(
  "SupportTicket",
  supportTicketSchema
);
