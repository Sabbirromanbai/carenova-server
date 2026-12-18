import { Router, Response, Request } from "express";
import { Appointment } from "../models/Appointment";
import { Transaction, publicTransaction } from "../models/Transaction";
import { AuthRequest, requireAuth } from "../middleware/auth";
import { asyncHandler, fail, isObjectIdString, makeTransactionId } from "../utils/helpers";
import { config, sslcommerzEnabled, stripeEnabled } from "../config";

const router = Router();

function serverBase(req: Request): string {
  // Prefer configured public URL; Host header is attacker-controllable.
  return config.serverUrl || `${req.protocol}://${req.get("host")}`;
}

/**
 * Mark a transaction + its appointment as paid/confirmed.
 * Atomic Pending->Paid claim: duplicate callbacks, replays and
 * Failed/Cancelled transactions can never flip to Paid.
 */
async function markPaid(transactionId: string) {
  const txn = await Transaction.findOneAndUpdate(
    { transactionId, status: "Pending" },
    { $set: { status: "Paid", paidAt: new Date() } },
    { new: true }
  );
  if (!txn) return Transaction.findOne({ transactionId });
  // Never resurrect a Cancelled/Completed appointment via a late callback.
  await Appointment.updateOne(
    { _id: txn.appointmentId, status: { $nin: ["Cancelled", "Completed"] } },
    { $set: { paymentStatus: "Paid", status: "Confirmed" } }
  );
  return txn;
}

async function markFailed(transactionId: string, status: "Failed" | "Cancelled") {
  return Transaction.findOneAndUpdate(
    { transactionId, status: "Pending" },
    { $set: { status } },
    { new: true }
  );
}

/**
 * Verify an SSLCommerz callback with the gateway validation API.
 * Returns true only when the gateway confirms VALID/VALIDATED for this
 * exact transaction, amount and currency. Never trust posted fields alone.
 */
async function verifySslCallback(body: any, expected: { transactionId: string; amount: number }) {
  const valId = typeof body?.val_id === "string" ? body.val_id : "";
  if (!valId) return false;
  const host = config.sslcommerz.isLive
    ? "https://securepay.sslcommerz.com"
    : "https://sandbox.sslcommerz.com";
  const qs = new URLSearchParams({
    val_id: valId,
    store_id: config.sslcommerz.storeId,
    store_passwd: config.sslcommerz.storePassword,
    format: "json",
  });
  try {
    const resp = await fetch(`${host}/validator/api/validationserverAPI.php?${qs}`, {
      signal: AbortSignal.timeout(15000),
    });
    const data: any = await resp.json();
    const status = String(data?.status || "").toUpperCase();
    return (
      (status === "VALID" || status === "VALIDATED") &&
      String(data?.tran_id || "") === expected.transactionId &&
      Math.abs(Number(data?.amount) - expected.amount) < 0.01 &&
      String(data?.currency || "BDT").toUpperCase() === "BDT"
    );
  } catch {
    return false;
  }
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
    if (!isObjectIdString(appointmentId))
      return fail(res, 400, "A valid appointmentId is required.");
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
    if (appointment.status === "Completed") {
      return fail(res, 409, "This consultation is already completed.");
    }

    const amount = appointment.fee;
    // Reuse an existing Pending transaction so retries/double-tabs cannot
    // create two payable transactions for one appointment.
    const existing = await Transaction.findOne({
      appointmentId: appointment._id,
      status: "Pending",
    }).sort({ createdAt: -1 });
    if (existing && existing.gateway === "Mock" && !sslcommerzEnabled) {
      return res.json({
        gatewayUrl: `${config.clientUrl}/payment/mock?transactionId=${existing.transactionId}`,
        transactionId: existing.transactionId,
        mode: "mock",
        amount,
      });
    }
    if (existing) {
      // Stale pending attempt (e.g. gateway mode changed): close it first.
      await markFailed(existing.transactionId, "Cancelled");
    }
    let transactionId = makeTransactionId();

    if (stripeEnabled) {
      await Transaction.create({
        transactionId, appointmentId: appointment._id, bookingRef: appointment.bookingRef,
        patientId: req.user!._id, amount, status: "Pending", gateway: "Stripe",
      });
      const form = new URLSearchParams({
        mode: "payment",
        success_url: `${config.clientUrl}/payment/success?transactionId=${transactionId}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${config.clientUrl}/payment/cancel?transactionId=${transactionId}`,
        "line_items[0][quantity]": "1",
        "line_items[0][price_data][currency]": "bdt",
        "line_items[0][price_data][unit_amount]": String(Math.round(amount * 100)),
        "line_items[0][price_data][product_data][name]": `CareNova consultation ${appointment.bookingRef}`,
        customer_email: req.user!.email,
        client_reference_id: transactionId,
        "metadata[transactionId]": transactionId,
      });
      try {
        const resp = await fetch("https://api.stripe.com/v1/checkout/sessions", {
          method: "POST",
          headers: { Authorization: `Bearer ${config.stripeSecretKey}`, "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(), signal: AbortSignal.timeout(15000),
        });
        const data: any = await resp.json();
        if (data?.url) return res.json({ gatewayUrl: data.url, transactionId, mode: "stripe", amount });
      } catch { /* fall through to SSLCommerz/mock below */ }
      await markFailed(transactionId, "Failed");
      transactionId = makeTransactionId();
      // fall through: try SSLCommerz, then demo mock
    }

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
      // Record the Pending transaction BEFORE contacting the gateway so a
      // payable session can never exist without a matching DB record.
      await Transaction.create({
        transactionId,
        appointmentId: appointment._id,
        bookingRef: appointment.bookingRef,
        patientId: req.user!._id,
        amount,
        status: "Pending",
        gateway: "SSLCommerz",
      });
      let data: any;
      try {
        const resp = await fetch(`${gatewayHost}/gwprocess/v4/api.php`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: form.toString(),
          signal: AbortSignal.timeout(15000),
        });
        data = await resp.json();
      } catch {
        data = null; // gateway unreachable -> demo mock fallback below
      }
      if (!data?.GatewayPageURL) {
        await markFailed(transactionId, "Failed");
        transactionId = makeTransactionId();
        await Transaction.create({
          transactionId, appointmentId: appointment._id, bookingRef: appointment.bookingRef,
          patientId: req.user!._id, amount, status: "Pending", gateway: "Mock",
        });
        return res.json({
          gatewayUrl: `${config.clientUrl}/payment/mock?transactionId=${transactionId}`,
          transactionId, mode: "mock", amount,
          note: "SSLCommerz sandbox unreachable from server; demo checkout fallback.",
        });
      }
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

const MOCK_METHODS = ["bKash", "Nagad", "Rocket", "Card"] as const;

function luhnOk(digits: string): boolean {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return digits.length > 0 && sum % 10 === 0;
}

/**
 * Validate the payment details sent by the mock checkout.
 * Returns { method, maskedAccount } or an error message string.
 * Full card number / CVC are validated only — never stored or logged.
 */
function validateMockDetails(body: any): { method: string; maskedAccount: string } | string {
  const method = String(body?.method || "");
  if (!MOCK_METHODS.includes(method as (typeof MOCK_METHODS)[number]))
    return "Choose a payment method (bKash, Nagad, Rocket or Card).";

  if (method === "Card") {
    const card = body?.card || {};
    const number = String(card.number || "").replace(/\D/g, "");
    if (!number) return "Enter your card number to continue.";
    if (number.length !== 16) return "Card number must be 16 digits.";
    if (!luhnOk(number)) return "This card number looks invalid — please check it.";
    const expiry = String(card.expiry || "");
    const m = expiry.match(/^(\d{2})\/(\d{2})$/);
    if (!expiry) return "Enter the card expiry (MM/YY).";
    if (!m) return "Expiry must be MM/YY.";
    const month = Number(m[1]);
    const year = 2000 + Number(m[2]);
    if (month < 1 || month > 12) return "Expiry month must be 01–12.";
    const now = new Date();
    if (year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1))
      return "This card has expired — use a future expiry date.";
    if (!/^\d{3}$/.test(String(card.cvc || ""))) return "CVC must be exactly 3 digits.";
    if (String(card.name || "").trim().length < 3) return "Enter the name on the card.";
    return { method, maskedAccount: `•••• ${number.slice(-4)}` };
  }

  let account = String(body?.account || "").replace(/[\s-]/g, "");
  if (account.startsWith("+880")) account = "0" + account.slice(4);
  else if (account.startsWith("880") && account.length === 13) account = "0" + account.slice(3);
  if (!account) return `Enter your ${method} account number to continue.`;
  if (!/^01[3-9]\d{8}$/.test(account))
    return "Enter a valid 11-digit mobile number (01XXXXXXXXX, starting 013–019).";
  return { method, maskedAccount: `${account.slice(0, 3)}••••${account.slice(-4)}` };
}

/**
 * POST /api/payments/mock/confirm
 * { transactionId, method, account } or { transactionId, method: "Card", card }
 * — completes a mock payment only with valid payment details.
 */
router.post(
  "/mock/confirm",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { transactionId } = req.body || {};
    if (typeof transactionId !== "string" || !transactionId)
      return fail(res, 400, "transactionId is required.");
    const details = validateMockDetails(req.body);
    if (typeof details === "string") return fail(res, 400, details);
    const txn = await Transaction.findOne({ transactionId, patientId: req.user!._id });
    if (!txn) return fail(res, 404, "Transaction not found.");
    if (txn.status !== "Pending") {
      return fail(
        res,
        409,
        txn.status === "Paid"
          ? "This payment has already been completed."
          : `This payment was ${txn.status.toLowerCase()} and cannot be completed. Please start a new payment.`
      );
    }
    const appt = await Appointment.findById(txn.appointmentId);
    if (!appt || appt.paymentStatus === "Paid" || appt.status === "Cancelled") {
      return fail(res, 409, "This appointment can no longer be paid for.");
    }
    txn.method = details.method;
    txn.maskedAccount = details.maskedAccount;
    await txn.save();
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
 * POST /api/payments/mock/cancel { transactionId } (patient, own txn)
 * Marks the pending mock transaction Cancelled so it cannot be paid later.
 */
router.post(
  "/mock/cancel",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { transactionId } = req.body || {};
    if (typeof transactionId !== "string" || !transactionId)
      return fail(res, 400, "transactionId is required.");
    const txn = await Transaction.findOne({ transactionId, patientId: req.user!._id });
    if (!txn) return fail(res, 404, "Transaction not found.");
    if (txn.status === "Pending") await markFailed(transactionId, "Cancelled");
    const updated = await Transaction.findOne({ transactionId });
    return res.json({ transaction: publicTransaction(updated!) });
  })
);

/**
 * SSLCommerz callbacks (browser redirect + IPN). The gateway posts
 * tran_id / val_id / status; we update the DB, then redirect the
 * patient back to the client payment result page.
 */
function callbackHandler(kind: "success" | "fail" | "cancel") {
  return asyncHandler(async (req: Request, res: Response) => {
    // Callbacks are only honoured when a real SSLCommerz store is configured.
    // In mock mode they must never mark anything paid — the validated mock
    // checkout (POST /mock/confirm) is the only way to complete a payment.
    if (!sslcommerzEnabled) {
      const tid =
        (req.body?.tran_id as string) || (req.query?.tran_id as string) ||
        (req.body?.transactionId as string) || (req.query?.transactionId as string) || "";
      return res.redirect(
        `${config.clientUrl}/payment/fail?transactionId=${encodeURIComponent(tid)}`
      );
    }
    const transactionId =
      (req.body?.tran_id as string) ||
      (req.query?.tran_id as string) ||
      (req.body?.transactionId as string) ||
      (req.query?.transactionId as string) ||
      "";
    let outcome: string = kind;
    if (transactionId && typeof transactionId === "string") {
      if (kind === "success") {
        // Only a gateway-validated callback may mark Paid.
        const txn = await Transaction.findOne({ transactionId });
        const verified =
          txn && req.method === "POST"
            ? await verifySslCallback(req.body, {
                transactionId,
                amount: txn.amount,
              })
            : false;
        if (verified) await markPaid(transactionId);
        else outcome = "fail";
      } else {
        await markFailed(transactionId, kind === "fail" ? "Failed" : "Cancelled");
      }
    }
    return res.redirect(
      `${config.clientUrl}/payment/${outcome}?transactionId=${encodeURIComponent(String(transactionId || ""))}`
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
    if (sslcommerzEnabled && transactionId && typeof transactionId === "string") {
      if (status === "VALID" || status === "VALIDATED") {
        const txn = await Transaction.findOne({ transactionId });
        if (
          txn &&
          (await verifySslCallback(req.body, { transactionId, amount: txn.amount }))
        ) {
          await markPaid(transactionId);
        }
      }
      else if (status === "FAILED") await markFailed(transactionId, "Failed");
      else if (status === "CANCELLED") await markFailed(transactionId, "Cancelled");
    }
    return res.json({ message: "IPN received." });
  })
);


/** GET /api/payments/stripe/verify?session_id=&transactionId= (patient) */
router.get("/stripe/verify", requireAuth("patient"), asyncHandler(async (req: AuthRequest, res: Response) => {
  const sessionId = String(req.query.session_id || "");
  const transactionId = String(req.query.transactionId || "");
  if (!stripeEnabled || !sessionId || !transactionId) return fail(res, 400, "Stripe session required.");
  const txn = await Transaction.findOne({ transactionId, patientId: req.user!._id });
  if (!txn) return fail(res, 404, "Transaction not found.");
  if (txn.status === "Paid") return res.json({ transaction: publicTransaction(txn) });
  const resp = await fetch(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { Authorization: `Bearer ${config.stripeSecretKey}` }, signal: AbortSignal.timeout(15000),
  });
  const data: any = await resp.json();
  if (data?.payment_status === "paid" && data?.client_reference_id === transactionId) {
    const paid = await markPaid(transactionId);
    return res.json({ transaction: publicTransaction(paid!) });
  }
  return fail(res, 402, "Stripe payment not completed.");
}));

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
