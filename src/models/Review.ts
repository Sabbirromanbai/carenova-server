import mongoose, { Schema, Document, Types } from "mongoose";

export interface IReview extends Document {
  doctorId: Types.ObjectId;
  patientId: Types.ObjectId;
  patientName: string;
  rating: number;
  comment: string;
  createdAt: Date;
}

const reviewSchema = new Schema<IReview>(
  {
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true, index: true },
    patientId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    patientName: { type: String, default: "" },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, default: "" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

reviewSchema.index({ patientId: 1, doctorId: 1 }, { unique: true });

export const Review = mongoose.model<IReview>("Review", reviewSchema);
