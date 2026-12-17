import mongoose, { Schema, Document, Types } from "mongoose";

export type DoctorStatus = "pending" | "approved" | "active" | "rejected" | "suspended";

export interface IDoctor extends Document {
  userId: Types.ObjectId;
  name: string;
  department: string;
  specialty: string;
  bmdc: string;
  fee: number;
  clinic: string;
  city: string;
  image: string;
  rating: number;
  reviews: number;
  experience: number;
  verified: boolean;
  status: DoctorStatus;
  bio: string;
  licenseDocUrl: string;
  createdAt: Date;
  updatedAt: Date;
}

const doctorSchema = new Schema<IDoctor>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    department: { type: String, required: true, index: true },
    specialty: { type: String, default: "" },
    bmdc: { type: String, default: "" },
    fee: { type: Number, required: true, min: 0 },
    clinic: { type: String, default: "" },
    city: { type: String, default: "", index: true },
    image: { type: String, default: "" },
    rating: { type: Number, default: 0, min: 0, max: 5 },
    reviews: { type: Number, default: 0 },
    experience: { type: Number, default: 0 },
    verified: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["pending", "approved", "active", "rejected", "suspended"],
      default: "pending",
      index: true,
    },
    bio: { type: String, default: "" },
    licenseDocUrl: { type: String, default: "" },
  },
  { timestamps: true }
);

export const Doctor = mongoose.model<IDoctor>("Doctor", doctorSchema);

/** Public visibility rule: only verified + approved/active doctors are listed. */
export const PUBLIC_DOCTOR_FILTER = {
  verified: true,
  status: { $in: ["approved", "active"] },
};

export function publicDoctor(d: IDoctor, nextSlot: string | null = null) {
  return {
    _id: d._id.toString(),
    userId: d.userId.toString(),
    name: d.name,
    department: d.department,
    specialty: d.specialty,
    bmdc: d.bmdc,
    fee: d.fee,
    clinic: d.clinic,
    city: d.city,
    image: d.image || "",
    rating: d.rating,
    reviews: d.reviews,
    experience: d.experience,
    verified: d.verified,
    bio: d.bio || "",
    nextSlot,
  };
}
