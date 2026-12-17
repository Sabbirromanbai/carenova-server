import mongoose, { Schema, Document, Types } from "mongoose";

export type SlotMode = "Online" | "In-Person";
export type SlotStatus = "available" | "booked";

export interface ISlot extends Document {
  doctorId: Types.ObjectId;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  fee: number;
  mode: SlotMode;
  status: SlotStatus;
}

const slotSchema = new Schema<ISlot>(
  {
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true, index: true },
    date: { type: String, required: true, index: true },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    fee: { type: Number, required: true, min: 0 },
    mode: { type: String, enum: ["Online", "In-Person"], default: "Online" },
    status: { type: String, enum: ["available", "booked"], default: "available" },
  },
  { timestamps: true }
);

slotSchema.index({ doctorId: 1, date: 1, startTime: 1 }, { unique: true });

export const Slot = mongoose.model<ISlot>("Slot", slotSchema);

export function publicSlot(s: ISlot) {
  return {
    _id: s._id.toString(),
    doctorId: s.doctorId.toString(),
    date: s.date,
    startTime: s.startTime,
    endTime: s.endTime,
    fee: s.fee,
    mode: s.mode,
    status: s.status,
  };
}
