import { Router, Response } from "express";
import { Doctor, PUBLIC_DOCTOR_FILTER } from "../models/Doctor";
import { asyncHandler, fail } from "../utils/helpers";
import { shapeDoctors } from "../utils/doctorShape";
import { config } from "../config";
import { rateLimit } from "../middleware/rateLimit";

const router = Router();

const DISCLAIMER = {
  en: "This AI guidance is for general information only and is not a substitute for professional medical advice, diagnosis or treatment. In an emergency, call 999 immediately.",
  bn: "এই AI পরামর্শ শুধু সাধারণ তথ্যের জন্য — এটি পেশাদার চিকিৎসকের পরামর্শ, রোগ নির্ণয় বা চিকিৎসার বিকল্প নয়। জরুরি অবস্থায় এখনই ৯৯৯ নম্বরে কল করুন।",
};

export type TriageLang = "en" | "bn";

/** Bangla script, or common Banglish words, => answer in Bangla. Else English. */
export function detectLang(raw: string): TriageLang {
  if (/[\u0980-\u09FF]/.test(raw)) return "bn";
  // Word-boundary matching so English "headache"/"major" are not Banglish.
  const words = new Set(raw.toLowerCase().split(/[^a-z]+/).filter(Boolean));
  const banglish = [
    "amar", "amr", "betha", "byatha", "jor", "matha", "buke", "buk", "shash", "sas",
    "baccha", "bacha", "sishu", "kashi", "sordi", "pet", "pete", "hatu", "komor",
    "chulkani", "gaye", "hocche", "hoche", "ache", "nai", "daktar",
    "bomi", "durbol", "chokh", "kan", "gola", "hat", "pa", "paye", "hate",
  ];
  return banglish.some((w) => words.has(w)) ? "bn" : "en";
}

const DEPT_BN: Record<string, string> = {
  Cardiology: "কার্ডিওলজি (হৃদরোগ)",
  Neurology: "নিউরোলজি (স্নায়ু ও মস্তিষ্ক)",
  Pediatrics: "পেডিয়াট্রিক্স (শিশু বিভাগ)",
  Dermatology: "ডার্মাটোলজি (ত্বক বিভাগ)",
  Orthopedics: "অর্থোপেডিক্স (হাড় ও জয়েন্ট)",
  "General Medicine": "জেনারেল মেডিসিন (সাধারণ চিকিৎসা)",
};

type Urgency = "low" | "medium" | "high" | "emergency";

interface TriageResult {
  reply: string;
  department: string;
  urgency: Urgency;
  lang: TriageLang;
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
  const lang = detectLang(raw);
  const pick = (en: string, bn: string) => (lang === "bn" ? bn : en);
  const m = raw.toLowerCase();
  const has = (...words: string[]) => words.some((w) => m.includes(w));

  // Emergency red flags first.
  if (
    has(
      "chest pain", "buke betha", "buk betha", "chest tight", "heart attack", "can't breathe", "cannot breathe",
      "difficulty breathing", "shortness of breath", "বুকে ব্যথা", "বুক ব্যথা",
      "শ্বাসকষ্ট", "হার্ট অ্যাটাক", "অজ্ঞান", "unconscious", "severe bleeding",
      "রক্তপাত", "stroke", "স্ট্রোক"
    )
  ) {
    return {
      department: "Cardiology",
      urgency: "emergency",
      lang,
      reply: pick(
        "Your symptoms may be an emergency. Chest pain or breathing difficulty can be a sign of a heart emergency — please call 999 or go to the nearest hospital emergency department right now, do not wait for an online appointment. After emergency care, a cardiologist can review your heart health in detail.",
        "আপনার লক্ষণগুলো জরুরি অবস্থার ইঙ্গিত হতে পারে। বুকে ব্যথা বা শ্বাসকষ্ট হার্টের জরুরি সমস্যার লক্ষণ হতে পারে — অনুগ্রহ করে এখনই ৯৯৯ নম্বরে কল করুন অথবা নিকটস্থ হাসপাতালের জরুরি বিভাগে যান, অনলাইন অ্যাপয়েন্টমেন্টের জন্য অপেক্ষা করবেন না। জরুরি চিকিৎসার পর একজন কার্ডিওলজিস্ট আপনার হার্টের অবস্থা বিস্তারিত দেখতে পারবেন।"
      ),
    };
  }
  if (
    has(
      "migraine", "headache", "matha betha", "matha byatha", "head pain", "মাথা ব্যথা", "মাথাব্যথা", "মাইগ্রেন",
      "dizziness", "মাথা ঘোরা", "seizure", "খিঁচুনি", "numbness", "অবশ",
      "memory loss", "nerve", "স্নায়ু"
    )
  ) {
    return {
      department: "Neurology",
      urgency: has("seizure", "খিঁচুনি", "অবশ", "numbness") ? "high" : "medium",
      lang,
      reply: pick(
        "Headache and migraine are usually assessed by a neurologist, who can check for triggers, nerve issues and the right preventive treatment. Rest in a dark, quiet room, drink water, and book a neurology slot below — especially if the pain is frequent, one-sided, or comes with nausea or vision changes.",
        "মাথা ব্যথা ও মাইগ্রেন সাধারণত নিউরোলজিস্ট দেখেন — তিনি ব্যথার কারণ, স্নায়ুর সমস্যা ও সঠিক প্রতিরোধমূলক চিকিৎসা ঠিক করে দিতে পারবেন। অন্ধকার ও শান্ত ঘরে বিশ্রাম নিন, পানি খান, আর নিচে নিউরোলজির স্লট বুক করুন — বিশেষ করে ব্যথা বারবার হলে, একপাশে হলে, বা বমি ভাব ও চোখে ঝাপসা দেখলে।"
      ),
    };
  }
  if (
    has(
      "child", "baby", "baccha", "infant", "toddler", "বাচ্চা", "শিশু", "ছেলে", "মেয়ে",
      "vaccination", "টিকা", "newborn", "নবজাতক"
    ) &&
    has("fever", "jor", "জ্বর", "cough", "kashi", "কাশি", "cold", "sordi", "সর্দি", "child", "baby", "baccha", "বাচ্চা", "শিশু", "টিকা", "vaccination")
  ) {
    return {
      department: "Pediatrics",
      urgency: has("high fever", "তীব্র জ্বর", "not eating", "খাচ্ছে না") ? "high" : "medium",
      lang,
      reply: pick(
        "Child health concerns are best handled by a pediatrician, who doses medicine by age and weight and checks growth and vaccination status. Keep your child hydrated, monitor temperature, and book a pediatrics slot below. Seek urgent care if fever is very high or your child is unusually sleepy.",
        "শিশুর যেকোনো সমস্যায় পেডিয়াট্রিক্স বিশেষজ্ঞই সবচেয়ে ভালো — তিনি বয়স ও ওজন অনুযায়ী ওষুধের ডোজ দেন এবং শিশুর বৃদ্ধি ও টিকার অবস্থা দেখেন। বাচ্চাকে পর্যাপ্ত পানি খাওয়ান, জ্বর মেপে রাখুন, আর নিচে শিশু বিভাগের স্লট বুক করুন। জ্বর খুব বেশি হলে বা বাচ্চা অস্বাভাবিক ঘুমঘুম থাকলে দ্রুত হাসপাতালে যান।"
      ),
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
      lang,
      reply: pick(
        "Skin, hair and allergy issues are treated by a dermatologist. Avoid scratching and harsh home remedies, note any new soap, food or medicine that may have triggered it, and book a dermatology slot below for a proper diagnosis and treatment plan.",
        "ত্বক, চুল ও অ্যালার্জির সমস্যার চিকিৎসা করেন ডার্মাটোলজিস্ট। চুলকাবেন না, কড়া ঘরোয়া উপায় এড়িয়ে চলুন, নতুন সাবান, খাবার বা ওষুধ থেকে সমস্যা শুরু হয়েছে কিনা খেয়াল করুন, আর সঠিক রোগ নির্ণয় ও চিকিৎসার জন্য নিচে ডার্মাটোলজির স্লট বুক করুন।"
      ),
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
      lang,
      reply: pick(
        "Bone, joint and back pain are assessed by an orthopedics specialist, who may advise an X-ray, physiotherapy or medicine. Rest the affected area, avoid heavy lifting, and book an orthopedics slot below.",
        "হাড়, জয়েন্ট ও কোমর/পিঠের ব্যথা অর্থোপেডিক্স বিশেষজ্ঞ দেখেন — তিনি প্রয়োজনে এক্স-রে, ফিজিওথেরাপি বা ওষুধের পরামর্শ দিতে পারেন। আক্রান্ত জায়গায় বিশ্রাম দিন, ভারী জিনিস তুলবেন না, আর নিচে অর্থোপেডিক্সের স্লট বুক করুন।"
      ),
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
      lang,
      reply: pick(
        "Heart-related symptoms such as palpitations or uncontrolled blood pressure should be reviewed by a cardiologist. Note your recent BP readings and current medicines, avoid heavy exertion until reviewed, and book a cardiology slot below. If you develop chest pain or breathlessness, call 999 immediately.",
        "বুক ধড়ফড় বা অনিয়ন্ত্রিত রক্তচাপের মতো হার্ট-সংক্রান্ত লক্ষণ কার্ডিওলজিস্টকে দেখানো উচিত। সাম্প্রতিক প্রেসারের রিডিং ও চলমান ওষুধের তালিকা লিখে রাখুন, দেখানোর আগে ভারী পরিশ্রম এড়িয়ে চলুন, আর নিচে কার্ডিওলজির স্লট বুক করুন। বুকে ব্যথা বা শ্বাসকষ্ট হলে এখনই ৯৯৯ নম্বরে কল করুন।"
      ),
    };
  }
  if (
    has(
      "fever", "jor", "জ্বর", "cold", "সর্দি", "cough", "কাশি", "flu", "diabetes",
      "ডায়াবেটিস", "thyroid", "থাইরয়েড", "stomach", "পেট", "weakness", "দুর্বল",
      "vomiting", "বমি", "diarrhea", "ডায়রিয়া"
    )
  ) {
    return {
      department: "General Medicine",
      urgency: has("high fever", "তীব্র জ্বর") ? "high" : "medium",
      lang,
      reply: pick(
        "For fever, cold, cough or general health problems, General Medicine is the right first stop — a general physician will examine you, order basic tests if needed, and refer you to a specialist if required. Drink plenty of fluids, rest, and book a slot below.",
        "জ্বর, সর্দি-কাশি বা সাধারণ শারীরিক সমস্যার জন্য জেনারেল মেডিসিনই প্রথম সঠিক জায়গা — চিকিৎসক আপনাকে পরীক্ষা করবেন, প্রয়োজনে সাধারণ টেস্ট দেবেন এবং দরকার হলে বিশেষজ্ঞের কাছে পাঠাবেন। বেশি করে পানি খান, বিশ্রাম নিন, আর নিচে স্লট বুক করুন।"
      ),
    };
  }
  return {
    department: "General Medicine",
    urgency: "low",
    lang,
    reply: pick(
      "Thank you. Based on what you described, the safest first step is a General Medicine consultation — the doctor will listen to your full history, examine you, and refer you to the right specialist if needed. You can also tell me more about your symptoms (where, since when, how severe) for a more specific suggestion.",
      "ধন্যবাদ। আপনার বর্ণনা অনুযায়ী সবচেয়ে নিরাপদ প্রথম ধাপ হলো জেনারেল মেডিসিনে দেখানো — চিকিৎসক আপনার পুরো ইতিহাস শুনবেন, পরীক্ষা করবেন এবং প্রয়োজনে সঠিক বিশেষজ্ঞের কাছে পাঠাবেন। আরও নির্দিষ্ট পরামর্শের জন্য লক্ষণগুলো বিস্তারিত বলতে পারেন (কোথায়, কবে থেকে, কতটা তীব্র)।"
    ),
  };
}

/** Optional Gemini-powered triage when GEMINI_API_KEY is configured. */
async function geminiTriage(message: string, lang: TriageLang): Promise<TriageResult | null> {
  try {
    const prompt = `You are CareNova's health triage assistant for patients in Bangladesh.
A patient wrote: "${message}"
Reply ONLY with JSON: {"reply": string, "department": one of ${JSON.stringify(DEPARTMENTS)}, "urgency": "low"|"medium"|"high"|"emergency"}
The patient wrote in ${lang === "bn" ? "Bangla" : "English"} — the reply MUST be entirely in ${lang === "bn" ? "Bangla script (বাংলা), no English sentences" : "English, no Bangla"}. The reply should be warm, 2-4 sentences, must not give a definite diagnosis or prescribe specific medicine doses, and must advise calling 999 for emergency symptoms.`;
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
    return { reply: String(parsed.reply), department: parsed.department, urgency, lang };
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
  rateLimit({ windowMs: 60 * 60 * 1000, max: 60 }),
  asyncHandler(async (req, res: Response) => {
    const { message } = req.body || {};
    if (!message || typeof message !== "string" || !message.trim() || message.length > 2000) {
      return fail(res, 400, "Please describe your symptoms (max 2000 characters).");
    }
    const lang = detectLang(message.trim());
    let result: TriageResult | null = null;
    if (config.geminiApiKey) result = await geminiTriage(message.trim(), lang);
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
      departmentLabel: result.lang === "bn" ? DEPT_BN[result.department] || result.department : result.department,
      urgency: result.urgency,
      lang: result.lang,
      doctors: await shapeDoctors(doctors),
      disclaimer: DISCLAIMER[result.lang],
    });
  })
);

export default router;
