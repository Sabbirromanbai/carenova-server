import mongoose, { Schema, Document } from "mongoose";

export type Role = "admin" | "operator" | "patient";
export type UserStatus = "active" | "suspended";

export interface IUser extends Document {
  name: string;
  email: string;
  password: string;
  role: Role;
  image: string;
  phone: string;
  bio: string;
  status: UserStatus;
  googleId: string;
  authProvider: "email" | "google";
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    password: { type: String, required: true },
    role: { type: String, enum: ["admin", "operator", "patient"], default: "patient" },
    image: { type: String, default: "" },
    phone: { type: String, default: "" },
    bio: { type: String, default: "" },
    status: { type: String, enum: ["active", "suspended"], default: "active" },
    googleId: { type: String, default: undefined, unique: true, sparse: true, index: true },
    authProvider: { type: String, enum: ["email", "google"], default: "email" },
  },
  { timestamps: true }
);

export const User = mongoose.model<IUser>("User", userSchema);

export function publicUser(u: IUser) {
  return {
    _id: u._id.toString(),
    name: u.name,
    email: u.email,
    role: u.role,
    image: u.image || "",
    phone: u.phone || "",
    bio: u.bio || "",
    status: u.status,
    createdAt: u.createdAt,
  };
}
