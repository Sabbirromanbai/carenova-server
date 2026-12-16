import { Router, Response } from "express";
import { Doctor, PUBLIC_DOCTOR_FILTER } from "../models/Doctor";
import { asyncHandler, fail } from "../utils/helpers";
import { shapeDoctors } from "../utils/doctorShape";
import { config } from "../config";

const router = Router();

const DISCLAIMER =
  "This AI guidance is for general information only and is not a substitute for professional medical advice, diagnosis or treatment. In an emergency, call 999 immediately.";

type Urgency = "low" | "medium" | "high" | "emergency";

interface TriageResult {
  reply: string;
  department: string;
  urgency: Urgency;
}

const DEPARTMENTS = [
  "Cardiology",
  "Neurology",
  "Pediatrics",
  "Dermatology",
  "Orthopedics",
  "General Medicine",
];

/**
 * Rule-based triage (Bangla + English keywords). Used whenever no
 * GEMINI_API_KEY is configured, and as a safe fallback if Gemini fails.
 */
function ruleBasedTriage(raw: string): TriageResult {
  const m = raw.toLowerCase();
  const has = (...words: string[]) => words.some((w) => m.includes(w));

  // Emergency red flags first.
  if (
    has(
      "chest pain", "chest tight", "heart attack", "can't breathe", "cannot breathe",
      "difficulty breathing", "shortness of breath", "বুকে ব্যথা", "বুক ব্যথা",
      "শ্বাসকষ্ট", "হার্ট অ্যাটাক", "অজ্ঞান", "unconscious", "severe bleeding",
      "রক্তপাত", "stroke", "স্ট্রোক"
    )
  ) {
    return {
      department: "Cardiology",
      urgency: "emergency",
      reply:
        "আপনার লক্ষণগুলো জরুরি হতে পারে। Chest pain or breathing difficulty can be a sign of a heart emergency — please call 999 or go to the nearest hospital emergency department right now, do not wait for an online appointment. After emergency care, a cardiologist can review your heart health in detail.",
    };
  }
  if (
    has(
      "migraine", "headache", "head pain", "মাথা ব্যথা", "মাথাব্যথা", "মাইগ্রেন",
      "dizziness", "মাথা ঘোরা", "seizure", "খিঁচুনি", "numbness", "অবশ",
      "memory loss", "nerve", "স্নায়ু"
    )
  ) {
    return {
      department: "Neurology",
      urgency: has("seizure", "খিঁচুনি", "অবশ", "numbness") ? "high" : "medium",
      reply:
        "মাথা ব্যথা / migraine is usually assessed by a neurologist, who can check for triggers, nerve issues and the right preventive treatment. Rest in a dark, quiet room, drink water, and book a neurology slot below — especially if the pain is frequent, one-sided, or comes with nausea or vision changes.",
    };
  }
  if (
    has(
      "child", "baby", "infant", "toddler", "বাচ্চা", "শিশু", "ছেলে", "মেয়ে",
      "vaccination", "টিকা", "newborn", "নবজাতক"
    ) &&
    has("fever", "জ্বর", "cough", "কাশি", "cold", "সর্দি", "child", "baby", "বাচ্চা", "শিশু", "টিকা", "vaccination")
  ) {
    return {
      department: "Pediatrics",
      urgency: has("high fever", "তীব্র জ্বর", "not eating", "খাচ্ছে না") ? "high" : "medium",
      reply:
        "শিশুর জ্বর / child health concerns are best handled by a pediatrician, who doses medicine by age and weight and checks growth and vaccination status. Keep your child hydrated, monitor temperature, and book a pediatrics slot below. Seek urgent care if fever is very high or your child is unusually sleepy.",
    };
  }
  if (
    has(
      "skin", "rash", "acne", "eczema", "allergy", "itching", "চুলকানি", "র্যাশ",
      "ব্রণ", "চামড়া", "ত্বক", "hair fall", "চুল পড়া", "fungal", "দাদ"
    )
  ) {
    return {
      department: "Dermatology",
      urgency: "low",
      reply:
        "ত্বকের সমস্যা / skin, hair and allergy issues are treated by a dermatologist. Avoid scratching and harsh home remedies, note any new soap, food or medicine that may have triggered it, and book a dermatology slot below for a proper diagnosis and treatment plan.",
    };
  }
  if (
    has(
      "joint", "back pain", "knee", "bone", "fracture", "shoulder", "হাঁটু",
      "কোমর", "পিঠে ব্যথা", "হাড়", "জয়েন্ট", "গিরা", "sports injury", "মচকা"
    )
  ) {
    return {
      department: "Orthopedics",
      urgency: has("fracture", "হাড় ভাঙা", "cannot walk", "হাঁটতে পারছি না") ? "high" : "medium",
      reply:
        "হাড়, জয়েন্ট বা কোমর/পিঠের ব্যথা — bone, joint and back pain are assessed by an orthopedics specialist, who may advise X-ray, physiotherapy or medicine. Rest the affected area, avoid heavy lifting, and book an orthopedics slot below.",
    };
  }
  if (
    has(
      "heart", "palpitation", "blood pressure", "bp ", "hypertension", "বুক ধড়ফড়",
      "রক্তচাপ", "প্রেসার"
    )
  ) {
    return {
      department: "Cardiology",
      urgency: "high",
      reply:
        "Heart-related symptoms such as palpitations or uncontrolled blood pressure should be reviewed by a cardiologist. Note your recent BP readings and current medicines, avoid heavy exertion until reviewed, and book a cardiology slot below. If you develop chest pain or breathlessness, call 999 immediately.",
    };
  }
  if (
    has(
      "fever", "জ্বর", "cold", "সর্দি", "cough", "কাশি", "flu", "diabetes",
      "ডায়াবেটিস", "thyroid", "থাইরয়েড", "stomach", "পেট", "weakness", "দুর্বল",
      "vomiting", "বমি", "diarrhea", "ডায়রিয়া"
    )
  ) {
    return {
      department: "General Medicine",
      urgency: has("high fever", "তীব্র জ্বর") ? "high" : "medium",
      reply:
        "জ্বর, সর্দি-কাশি বা সাধারণ শারীরিক সমস্যার জন্য General Medicine is the right first stop — a general physician will examine you, order basic tests if needed, and refer you to a specialist if required. Drink plenty of fluids, rest, and book a slot below.",
    };
  }
  return {
    department: "General Medicine",
    urgency: "low",
    reply:
      "ধন্যবাদ। Based on what you described, the safest first step is a General Medicine consultation — the doctor will listen to your full history, examine you, and refer you to the right specialist if needed. You can also tell me more about your symptoms (where, since when, how severe) for a more specific suggestion.",
  };
}

/** Optional Gemini-powered triage when GEMINI_API_KEY is configured. */
async function geminiTriage(message: string): Promise<TriageResult | null> {
  try {
    const prompt = `You are CareNova's health triage assistant for patients in Bangladesh.
A patient wrote: "${message}"
Reply ONLY with JSON: {"reply": string, "department": one of ${JSON.stringify(DEPARTMENTS)}, "urgency": "low"|"medium"|"high"|"emergency"}
The reply should be warm, 2-4 sentences, may mix simple Bangla and English if the patient used Bangla, must not give a definite diagnosis or prescribe specific medicine doses, and must advise calling 999 for emergency symptoms.`;
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${config.geminiApiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json" },
        }),
      }
    );
    if (!resp.ok) return null;
    const data: any = await resp.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    const parsed = JSON.parse(text);
    if (!parsed.reply || !DEPARTMENTS.includes(parsed.department)) return null;
    const urgency: Urgency = ["low", "medium", "high", "emergency"].includes(parsed.urgency)
      ? parsed.urgency
      : "medium";
    return { reply: String(parsed.reply), department: parsed.department, urgency };
  } catch {
    return null;
  }
}

/**
 * POST /api/ai/triage { message } (public)
 * -> { reply, department, urgency, doctors: top 3 verified in dept, disclaimer }
 */
router.post(
  "/triage",
  asyncHandler(async (req, res: Response) => {
    const { message } = req.body || {};
    if (!message || typeof message !== "string" || !message.trim()) {
      return fail(res, 400, "Please describe your symptoms in the message field.");
    }
    let result: TriageResult | null = null;
    if (config.geminiApiKey) result = await geminiTriage(message.trim());
    if (!result) result = ruleBasedTriage(message.trim());

    const doctors = await Doctor.find({
      ...PUBLIC_DOCTOR_FILTER,
      department: result.department,
    })
      .sort({ rating: -1, reviews: -1 })
      .limit(3);

    return res.json({
      reply: result.reply,
      department: result.department,
      urgency: result.urgency,
      doctors: await shapeDoctors(doctors),
      disclaimer: DISCLAIMER,
    });
  })
);

export default router;
