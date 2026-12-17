import { Doctor, IDoctor, publicDoctor } from "../models/Doctor";
import { Slot } from "../models/Slot";
import { todayStr } from "./helpers";

/** Earliest upcoming available slot label per doctor, e.g. "2026-12-17 18:30". */
export async function nextSlotMap(doctorIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (doctorIds.length === 0) return map;
  const slots = await Slot.find({
    doctorId: { $in: doctorIds },
    status: "available",
    date: { $gte: todayStr() },
  })
    .sort({ date: 1, startTime: 1 })
    .lean();
  for (const s of slots) {
    const key = s.doctorId.toString();
    if (!map.has(key)) map.set(key, `${s.date} ${s.startTime}`);
  }
  return map;
}

export async function shapeDoctors(doctors: IDoctor[]) {
  const map = await nextSlotMap(doctors.map((d) => d._id.toString()));
  return doctors.map((d) => publicDoctor(d, map.get(d._id.toString()) || null));
}

export async function shapeDoctor(doctor: IDoctor) {
  const [shaped] = await shapeDoctors([doctor]);
  return shaped;
}

export async function findDoctorByUser(userId: string) {
  return Doctor.findOne({ userId });
}

/** True only for verified + approved/active doctors (operator actions gate). */
export function isVerifiedDoctor(d: IDoctor | null): boolean {
  return Boolean(d && d.verified && (d.status === "approved" || d.status === "active"));
}
