import { Appointment } from "../models/Appointment";
import { Slot } from "../models/Slot";
/** Unpaid Pending bookings older than 30 min expire: cancelled + slot freed,
 *  so a hoarded/abandoned checkout never blocks other patients forever. */
export async function expireStalePending(filter: Record<string, unknown> = {}) {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000);
  const stale = await Appointment.find({
    ...filter, status: "Pending", paymentStatus: "Unpaid", createdAt: { $lt: cutoff },
  }).select("_id slotId");
  for (const a of stale) {
    const updated = await Appointment.findOneAndUpdate(
      { _id: a._id, status: "Pending", paymentStatus: "Unpaid" },
      { $set: { status: "Cancelled" } }
    );
    if (updated) await Slot.updateOne({ _id: a.slotId, status: "booked" }, { $set: { status: "available" } });
  }
  return stale.length;
}
