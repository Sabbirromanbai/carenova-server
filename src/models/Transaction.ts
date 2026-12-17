import mongoose, { Schema, Document, Types } from "mongoose";

export type TransactionStatus = "Pending" | "Paid" | "Failed" | "Cancelled";

export interface ITransaction extends Document {
  transactionId: string;
  appointmentId: Types.ObjectId;
  bookingRef: string;
  patientId: Types.ObjectId;
  amount: number;
  status: TransactionStatus;
  gateway: string; // "SSLCommerz" | "Mock"
  method?: string; // "bKash" | "Nagad" | "Rocket" | "Card"
  maskedAccount?: string; // e.g. "017••••5678" or "•••• 4242" — never full details
  createdAt: Date;
  paidAt?: Date;
}

const transactionSchema = new Schema<ITransaction>(
  {
    transactionId: { type: String, required: true, unique: true, index: true },
    appointmentId: { type: Schema.Types.ObjectId, ref: "Appointment", required: true, index: true },
    bookingRef: { type: String, default: "" },
    patientId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    amount: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ["Pending", "Paid", "Failed", "Cancelled"],
      default: "Pending",
      index: true,
    },
    gateway: { type: String, default: "Mock" },
    method: { type: String, default: "" },
    maskedAccount: { type: String, default: "" },
    paidAt: { type: Date },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

transactionSchema.index(
  { appointmentId: 1 },
  { unique: true, partialFilterExpression: { status: "Pending" } }
);

export const Transaction = mongoose.model<ITransaction>("Transaction", transactionSchema);

export function publicTransaction(t: ITransaction) {
  return {
    _id: t._id.toString(),
    transactionId: t.transactionId,
    appointmentId: t.appointmentId.toString(),
    bookingRef: t.bookingRef,
    patientId: t.patientId.toString(),
    amount: t.amount,
    status: t.status,
    gateway: t.gateway,
    method: t.method || "",
    maskedAccount: t.maskedAccount || "",
    createdAt: t.createdAt,
    paidAt: t.paidAt || null,
  };
}
