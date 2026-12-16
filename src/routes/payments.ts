import { Router, Response, Request } from "express";
import { Appointment } from "../models/Appointment";
import { Transaction, publicTransaction } from "../models/Transaction";
import { AuthRequest, requireAuth } from "../middleware/auth";
import { asyncHandler, fail, makeTransactionId } from "../utils/helpers";
import { config, sslcommerzEnabled } from "../config";

const router = Router();

function serverBase(req: Request): string {
  return `${req.protocol}://${req.get("host")}`;
}

/** Mark a transaction + its appointment as paid/confirmed. Idempotent. */
async function markPaid(transactionId: string) {
  const txn = await Transaction.findOne({ transactionId });
  if (!txn) return null;
  if (txn.status !== "Paid") {
    txn.status = "Paid";
    txn.paidAt = new Date();
    await txn.save();
    await Appointment.updateOne(
      { _id: txn.appointmentId },
      { $set: { paymentStatus: "Paid", status: "Confirmed" } }
    );
  }
  return txn;
}

async function markFailed(transactionId: string, status: "Failed" | "Cancelled") {
  const txn = await Transaction.findOne({ transactionId });
  if (txn && txn.status === "Pending") {
    txn.status = status;
    await txn.save();
  }
  return txn;
}

/**
 * POST /api/payments/init { appointmentId } (patient)
 * - SSLCommerz credentials in env -> real sandbox/live session init.
 * - Otherwise -> mock gateway page on the client (demo-friendly).
 */
router.post(
  "/init",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { appointmentId } = req.body || {};
    if (!appointmentId) return fail(res, 400, "appointmentId is required.");
    const appointment = await Appointment.findOne({
      _id: appointmentId,
      patientId: req.user!._id,
    });
    if (!appointment) return fail(res, 404, "Appointment not found.");
    if (appointment.paymentStatus === "Paid") {
      return fail(res, 409, "This appointment has already been paid for.");
    }
    if (appointment.status === "Cancelled") {
      return fail(res, 409, "A cancelled appointment cannot be paid for.");
    }

    const transactionId = makeTransactionId();
    const amount = appointment.fee;

    if (sslcommerzEnabled) {
      const base = serverBase(req);
      const gatewayHost = config.sslcommerz.isLive
        ? "https://securepay.sslcommerz.com"
        : "https://sandbox.sslcommerz.com";
      const form = new URLSearchParams({
        store_id: config.sslcommerz.storeId,
        store_passwd: config.sslcommerz.storePassword,
        total_amount: String(amount),
        currency: "BDT",
        tran_id: transactionId,
        success_url: `${base}/api/payments/success`,
        fail_url: `${base}/api/payments/fail`,
        cancel_url: `${base}/api/payments/cancel`,
        ipn_url: `${base}/api/payments/ipn`,
        shipping_method: "NO",
        product_name: `CareNova consultation ${appointment.bookingRef}`,
        product_category: "Healthcare",
        product_profile: "general",
        cus_name: req.user!.name,
        cus_email: req.user!.email,
        cus_add1: "Dhaka",
        cus_city: "Dhaka",
        cus_country: "Bangladesh",
        cus_phone: req.user!.phone || "01700000000",
      });
      let data: any;
      try {
        const resp = await fetch(`${gatewayHost}/gwprocess/v4/api.php`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(),
        });
        data = await resp.json();
      } catch {
        return fail(res, 502, "Could not reach the SSLCommerz gateway. Please try again.");
      }
      if (!data?.GatewayPageURL) {
        return fail(
          res,
          502,
          `SSLCommerz session failed: ${data?.failedreason || "unknown gateway error"}`
        );
      }
      await Transaction.create({
        transactionId,
        appointmentId: appointment._id,
        bookingRef: appointment.bookingRef,
        patientId: req.user!._id,
        amount,
        status: "Pending",
        gateway: "SSLCommerz",
      });
      return res.json({
        gatewayUrl: data.GatewayPageURL,
        transactionId,
        mode: "sslcommerz",
        amount,
      });
    }

    // Mock mode: no gateway credentials configured (local / demo deploy).
    await Transaction.create({
      transactionId,
      appointmentId: appointment._id,
      bookingRef: appointment.bookingRef,
      patientId: req.user!._id,
      amount,
      status: "Pending",
      gateway: "Mock",
    });
    return res.json({
      gatewayUrl: `${config.clientUrl}/payment/mock?transactionId=${transactionId}`,
      transactionId,
      mode: "mock",
      amount,
    });
  })
);

/** POST /api/payments/mock/confirm { transactionId } — completes a mock payment. */
router.post(
  "/mock/confirm",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { transactionId } = req.body || {};
    if (!transactionId) return fail(res, 400, "transactionId is required.");
    const txn = await Transaction.findOne({ transactionId, patientId: req.user!._id });
    if (!txn) return fail(res, 404, "Transaction not found.");
    const paid = await markPaid(transactionId);
    const appointment = await Appointment.findById(txn.appointmentId);
    return res.json({
      transaction: publicTransaction(paid!),
      appointment: appointment
        ? {
            _id: appointment._id.toString(),
            bookingRef: appointment.bookingRef,
            status: appointment.status,
            paymentStatus: appointment.paymentStatus,
          }
        : null,
    });
  })
);

/**
 * SSLCommerz callbacks (browser redirect + IPN). The gateway posts
 * tran_id / val_id / status; we update the DB, then redirect the
 * patient back to the client payment result page.
 */
function callbackHandler(kind: "success" | "fail" | "cancel") {
  return asyncHandler(async (req: Request, res: Response) => {
    const transactionId =
      (req.body?.tran_id as string) ||
      (req.query?.tran_id as string) ||
      (req.body?.transactionId as string) ||
      (req.query?.transactionId as string) ||
      "";
    if (transactionId) {
      if (kind === "success") await markPaid(transactionId);
      else await markFailed(transactionId, kind === "fail" ? "Failed" : "Cancelled");
    }
    return res.redirect(
      `${config.clientUrl}/payment/${kind}?transactionId=${encodeURIComponent(transactionId)}`
    );
  });
}

router.get("/success", callbackHandler("success"));
router.post("/success", callbackHandler("success"));
router.get("/fail", callbackHandler("fail"));
router.post("/fail", callbackHandler("fail"));
router.get("/cancel", callbackHandler("cancel"));
router.post("/cancel", callbackHandler("cancel"));

/** POST /api/payments/ipn — server-to-server notification from SSLCommerz. */
router.post(
  "/ipn",
  asyncHandler(async (req: Request, res: Response) => {
    const transactionId = (req.body?.tran_id as string) || "";
    const status = String(req.body?.status || "").toUpperCase();
    if (transactionId) {
      if (status === "VALID" || status === "VALIDATED") await markPaid(transactionId);
      else if (status === "FAILED") await markFailed(transactionId, "Failed");
      else if (status === "CANCELLED") await markFailed(transactionId, "Cancelled");
    }
    return res.json({ message: "IPN received." });
  })
);

/** GET /api/payments/mine (patient) */
router.get(
  "/mine",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const transactions = await Transaction.find({ patientId: req.user!._id }).sort({
      createdAt: -1,
    });
    return res.json({ transactions: transactions.map(publicTransaction) });
  })
);

/** GET /api/payments/:transactionId (patient own, or admin) */
router.get(
  "/:transactionId",
  requireAuth("patient", "admin"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const filter: Record<string, unknown> = { transactionId: req.params.transactionId };
    if (req.user!.role === "patient") filter.patientId = req.user!._id;
    const txn = await Transaction.findOne(filter);
    if (!txn) return fail(res, 404, "Transaction not found.");
    const appointment = await Appointment.findById(txn.appointmentId);
    return res.json({
      transaction: publicTransaction(txn),
      appointment: appointment
        ? {
            _id: appointment._id.toString(),
            bookingRef: appointment.bookingRef,
            doctorName: appointment.doctorName,
            department: appointment.department,
            date: appointment.date,
            startTime: appointment.startTime,
            endTime: appointment.endTime,
            mode: appointment.mode,
            fee: appointment.fee,
            status: appointment.status,
            paymentStatus: appointment.paymentStatus,
          }
        : null,
    });
  })
);

export default router;
