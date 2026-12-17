import mongoose, { Schema, Document, Types } from "mongoose";

export type AppointmentStatus =
  | "Pending"
  | "Confirmed"
  | "In-Progress"
  | "Completed"
  | "Cancelled";
export type PaymentStatus = "Unpaid" | "Paid";

export interface IPrescription {
  diagnosis: string;
  medicines: string;
  notes: string;
  createdAt?: Date;
}

export interface IAppointment extends Document {
  bookingRef: string;
  patientId: Types.ObjectId;
  patientName: string;
  doctorId: Types.ObjectId;
  doctorName: string;
  department: string;
  slotId: Types.ObjectId;
  date: string;
  startTime: string;
  endTime: string;
  mode: "Online" | "In-Person";
  fee: number;
  status: AppointmentStatus;
  paymentStatus: PaymentStatus;
  symptoms: string;
  history: string;
  prescription?: IPrescription;
  attendance?: "Present" | "Absent" | "";
  createdAt: Date;
  updatedAt: Date;
}

const prescriptionSchema = new Schema<IPrescription>(
  {
    diagnosis: { type: String, default: "" },
    medicines: { type: String, default: "" },
    notes: { type: String, default: "" },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const appointmentSchema = new Schema<IAppointment>(
  {
    bookingRef: { type: String, required: true, unique: true, index: true },
    patientId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    patientName: { type: String, default: "" },
    doctorId: { type: Schema.Types.ObjectId, ref: "Doctor", required: true, index: true },
    doctorName: { type: String, default: "" },
    department: { type: String, default: "" },
    slotId: { type: Schema.Types.ObjectId, ref: "Slot", required: true },
    date: { type: String, required: true },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    mode: { type: String, enum: ["Online", "In-Person"], default: "Online" },
    fee: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ["Pending", "Confirmed", "In-Progress", "Completed", "Cancelled"],
      default: "Pending",
      index: true,
    },
    paymentStatus: { type: String, enum: ["Unpaid", "Paid"], default: "Unpaid" },
    symptoms: { type: String, default: "" },
    history: { type: String, default: "" },
    prescription: { type: prescriptionSchema, default: undefined },
    attendance: { type: String, enum: ["Present", "Absent", ""], default: "" },
  },
  { timestamps: true }
);

appointmentSchema.index(
  { slotId: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ["Pending", "Confirmed", "In-Progress", "Completed"] } } }
);

export const Appointment = mongoose.model<IAppointment>("Appointment", appointmentSchema);

export function publicAppointment(a: IAppointment) {
  return {
    _id: a._id.toString(),
    bookingRef: a.bookingRef,
    patientId: a.patientId.toString(),
    patientName: a.patientName,
    doctorId: a.doctorId.toString(),
    doctorName: a.doctorName,
    department: a.department,
    slotId: a.slotId.toString(),
    date: a.date,
    startTime: a.startTime,
    endTime: a.endTime,
    mode: a.mode,
    fee: a.fee,
    status: a.status,
    paymentStatus: a.paymentStatus,
    symptoms: a.symptoms || "",
    attendance: a.attendance || "",
    history: a.history || "",
    ...(a.prescription
      ? {
          prescription: {
            diagnosis: a.prescription.diagnosis,
            medicines: a.prescription.medicines,
            notes: a.prescription.notes,
          },
        }
      : {}),
    createdAt: a.createdAt,
  };
}
