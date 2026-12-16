import bcrypt from "bcryptjs";
import { User } from "../models/User";
import { Doctor } from "../models/Doctor";
import { Department } from "../models/Department";
import { Slot } from "../models/Slot";
import { Appointment } from "../models/Appointment";
import { Transaction } from "../models/Transaction";
import { Review } from "../models/Review";
import { Wishlist } from "../models/Wishlist";
import { todayStr } from "../utils/helpers";

const img = (id: string) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=800&q=80`;

const DEPARTMENTS = [
  {
    name: "Cardiology",
    description: "Heart, blood pressure and chest pain care by senior cardiologists.",
    icon: "HeartPulse",
  },
  {
    name: "Neurology",
    description: "Migraine, stroke, epilepsy and nerve disorder treatment.",
    icon: "Brain",
  },
  {
    name: "Pediatrics",
    description: "Gentle child health, vaccination and growth monitoring.",
    icon: "Baby",
  },
  {
    name: "Dermatology",
    description: "Skin, hair and allergy care with modern treatment plans.",
    icon: "Sparkles",
  },
  {
    name: "Orthopedics",
    description: "Bone, joint, back pain and sports injury recovery.",
    icon: "Bone",
  },
  {
    name: "General Medicine",
    description: "Fever, diabetes, thyroid and everyday health concerns.",
    icon: "Stethoscope",
  },
];

interface DoctorSeed {
  name: string;
  email: string;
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
  bio: string;
}

const VERIFIED_DOCTORS: DoctorSeed[] = [
  {
    name: "Dr. Farhana Rahman",
    email: "doctor@carenova.health",
    department: "Cardiology",
    specialty: "Interventional Cardiologist",
    bmdc: "BMDC-A-48213",
    fee: 1500,
    clinic: "Evercare Hospital",
    city: "Dhaka",
    image: img("photo-1559839734-2b71ea197ec2"),
    rating: 4.9,
    reviews: 412,
    experience: 14,
    bio: "Senior consultant cardiologist specialising in hypertension, heart failure and preventive cardiology. MBBS, MD (Cardiology), Dhaka Medical College.",
  },
  {
    name: "Dr. Tanvir Hasan",
    email: "tanvir.hasan@carenova.health",
    department: "Neurology",
    specialty: "Neurologist & Stroke Specialist",
    bmdc: "BMDC-A-51740",
    fee: 1200,
    clinic: "Chattogram Medical College",
    city: "Chattogram",
    image: img("photo-1612349317150-e413f6a5b16d"),
    rating: 4.8,
    reviews: 286,
    experience: 11,
    bio: "Neurologist treating migraine, epilepsy and stroke recovery with a patient-first approach. MBBS, MD (Neurology).",
  },
  {
    name: "Dr. Nusrat Jahan",
    email: "nusrat.jahan@carenova.health",
    department: "Pediatrics",
    specialty: "Child Health Specialist",
    bmdc: "BMDC-A-60328",
    fee: 1000,
    clinic: "Imperial Hospital",
    city: "Chattogram",
    image: img("photo-1594824476967-48c8b964273f"),
    rating: 5.0,
    reviews: 529,
    experience: 9,
    bio: "Pediatrician focused on newborn care, vaccination schedules and childhood nutrition. MBBS, DCH, FCPS (Pediatrics).",
  },
  {
    name: "Dr. Ariful Islam",
    email: "ariful.islam@carenova.health",
    department: "Orthopedics",
    specialty: "Orthopedic & Trauma Surgeon",
    bmdc: "BMDC-A-45981",
    fee: 1300,
    clinic: "Square Hospital",
    city: "Dhaka",
    image: img("photo-1622253692010-333f2da6031d"),
    rating: 4.9,
    reviews: 198,
    experience: 12,
    bio: "Orthopedic surgeon for joint replacement, sports injuries and chronic back pain. MBBS, MS (Orthopedics).",
  },
  {
    name: "Dr. Sadia Afrin",
    email: "sadia.afrin@carenova.health",
    department: "General Medicine",
    specialty: "Internal Medicine Physician",
    bmdc: "BMDC-A-71205",
    fee: 800,
    clinic: "United Hospital",
    city: "Dhaka",
    image: img("photo-1582750433449-648ed127bb54"),
    rating: 4.8,
    reviews: 664,
    experience: 8,
    bio: "General physician managing diabetes, thyroid disorders and everyday health concerns for the whole family. MBBS, FCPS (Medicine).",
  },
  {
    name: "Dr. Mahmudul Karim",
    email: "mahmudul.karim@carenova.health",
    department: "Dermatology",
    specialty: "Dermatologist & Venereologist",
    bmdc: "BMDC-A-53867",
    fee: 900,
    clinic: "Sylhet MAG Osmani Medical",
    city: "Sylhet",
    image: img("photo-1666214280557-f1b5022eb634"),
    rating: 4.7,
    reviews: 173,
    experience: 10,
    bio: "Dermatologist treating acne, eczema, fungal infections and hair loss with evidence-based care. MBBS, DDV.",
  },
  {
    name: "Dr. Kamrul Hasan",
    email: "kamrul.hasan@carenova.health",
    department: "Cardiology",
    specialty: "Clinical Cardiologist",
    bmdc: "BMDC-A-39054",
    fee: 1400,
    clinic: "National Heart Foundation",
    city: "Dhaka",
    image: img("photo-1551601651-2a8555f1a136"),
    rating: 4.8,
    reviews: 231,
    experience: 16,
    bio: "Cardiologist with sixteen years of experience in ECG, echocardiography and long-term heart disease management.",
  },
  {
    name: "Dr. Sharmin Sultana",
    email: "sharmin.sultana@carenova.health",
    department: "Neurology",
    specialty: "Neurologist",
    bmdc: "BMDC-A-47620",
    fee: 1500,
    clinic: "Square Hospital",
    city: "Dhaka",
    image: img("photo-1651008376811-b90baee60c1f"),
    rating: 4.9,
    reviews: 304,
    experience: 13,
    bio: "Neurologist specialising in headache disorders, neuropathy and movement disorders. MBBS, MD (Neurology).",
  },
  {
    name: "Dr. Rezaul Karim",
    email: "rezaul.karim@carenova.health",
    department: "Pediatrics",
    specialty: "Pediatrician",
    bmdc: "BMDC-A-68419",
    fee: 700,
    clinic: "Khulna Medical College",
    city: "Khulna",
    image: img("photo-1550831107-1553da8c8464"),
    rating: 4.6,
    reviews: 142,
    experience: 7,
    bio: "Pediatrician caring for infants and children across the Khulna region, with a focus on growth and immunisation.",
  },
  {
    name: "Dr. Farida Yasmin",
    email: "farida.yasmin@carenova.health",
    department: "Dermatology",
    specialty: "Skin & Laser Specialist",
    bmdc: "BMDC-A-52936",
    fee: 1100,
    clinic: "Evercare Hospital",
    city: "Dhaka",
    image: img("photo-1584982751601-97dcc096659c"),
    rating: 4.8,
    reviews: 219,
    experience: 9,
    bio: "Dermatologist offering medical and cosmetic skin care, allergy testing and laser treatments.",
  },
  {
    name: "Dr. Habibur Rahman",
    email: "habibur.rahman@carenova.health",
    department: "Orthopedics",
    specialty: "Orthopedic Surgeon",
    bmdc: "BMDC-A-41783",
    fee: 1000,
    clinic: "Chattogram Medical College",
    city: "Chattogram",
    image: img("photo-1631217868264-e5b90bb7e133"),
    rating: 4.7,
    reviews: 167,
    experience: 15,
    bio: "Orthopedic surgeon experienced in fracture care, arthritis management and rehabilitation planning.",
  },
  {
    name: "Dr. Nasrin Akter",
    email: "nasrin.akter@carenova.health",
    department: "General Medicine",
    specialty: "General Physician",
    bmdc: "BMDC-A-74012",
    fee: 600,
    clinic: "Sylhet MAG Osmani Medical",
    city: "Sylhet",
    image: img("photo-1579684385127-1ef15d508118"),
    rating: 4.6,
    reviews: 388,
    experience: 6,
    bio: "General physician for fever, respiratory infections and chronic disease follow-up in Sylhet.",
  },
  {
    name: "Dr. Imran Chowdhury",
    email: "imran.chowdhury@carenova.health",
    department: "Cardiology",
    specialty: "Senior Consultant Cardiologist",
    bmdc: "BMDC-A-35247",
    fee: 2000,
    clinic: "United Hospital",
    city: "Dhaka",
    image: img("photo-1537368910025-700350fe46c7"),
    rating: 5.0,
    reviews: 451,
    experience: 18,
    bio: "Senior cardiologist and angiography specialist with eighteen years of practice in Bangladesh and abroad.",
  },
  {
    name: "Dr. Tahmina Begum",
    email: "tahmina.begum@carenova.health",
    department: "Pediatrics",
    specialty: "Neonatologist & Pediatrician",
    bmdc: "BMDC-A-49830",
    fee: 1200,
    clinic: "Square Hospital",
    city: "Dhaka",
    image: img("photo-1622902046580-2b47f47f5471"),
    rating: 4.9,
    reviews: 276,
    experience: 10,
    bio: "Neonatologist and pediatrician supporting newborns, premature babies and early childhood development.",
  },
];

const PENDING_DOCTORS: DoctorSeed[] = [
  {
    name: "Dr. Rakibul Islam",
    email: "rakibul.islam@carenova.health",
    department: "Cardiology",
    specialty: "Cardiologist",
    bmdc: "BMDC-A-81562",
    fee: 1000,
    clinic: "Chattogram Medical College",
    city: "Chattogram",
    image: img("photo-1612349317150-e413f6a5b16d"),
    rating: 0,
    reviews: 0,
    experience: 5,
    bio: "Cardiologist applying to join CareNova; BMDC registration submitted for verification.",
  },
  {
    name: "Dr. Shahnaz Parvin",
    email: "shahnaz.parvin@carenova.health",
    department: "Dermatology",
    specialty: "Dermatologist",
    bmdc: "BMDC-A-82904",
    fee: 850,
    clinic: "Khulna Medical College",
    city: "Khulna",
    image: img("photo-1594824476967-48c8b964273f"),
    rating: 0,
    reviews: 0,
    experience: 4,
    bio: "Dermatologist applying to join CareNova; license documents submitted for verification.",
  },
];

const SLOT_TIMES: Array<[string, string]> = [
  ["10:00", "10:30"],
  ["12:00", "12:30"],
  ["16:00", "16:30"],
  ["18:30", "19:00"],
  ["20:00", "20:30"],
];

let refCounter = 100000;
function nextRef(): string {
  refCounter += 1;
  return `CN-${refCounter}`;
}

export async function seedAll(): Promise<void> {
  const adminPass = await bcrypt.hash("Admin@1234", 10);
  const doctorPass = await bcrypt.hash("Doctor@123", 10);
  const patientPass = await bcrypt.hash("Patient@123", 10);

  await Department.insertMany(DEPARTMENTS);

  await User.create({
    name: "CareNova Admin",
    email: "admin@caresync.com",
    password: adminPass,
    role: "admin",
    image: img("photo-1631217868264-e5b90bb7e133"),
    phone: "01700000000",
    bio: "Platform administrator for CareNova.",
    status: "active",
  });

  // Verified doctors (+ their operator user accounts).
  const doctorDocs = [];
  for (const d of VERIFIED_DOCTORS) {
    const user = await User.create({
      name: d.name,
      email: d.email,
      password: doctorPass,
      role: "operator",
      image: d.image,
      phone: "01800000000",
      bio: d.bio,
      status: "active",
    });
    const doctor = await Doctor.create({
      userId: user._id,
      name: d.name,
      department: d.department,
      specialty: d.specialty,
      bmdc: d.bmdc,
      fee: d.fee,
      clinic: d.clinic,
      city: d.city,
      image: d.image,
      rating: d.rating,
      reviews: d.reviews,
      experience: d.experience,
      verified: true,
      status: "approved",
      bio: d.bio,
    });
    doctorDocs.push(doctor);
  }

  // Pending doctor applications for the admin verification demo.
  for (const d of PENDING_DOCTORS) {
    const user = await User.create({
      name: d.name,
      email: d.email,
      password: doctorPass,
      role: "operator",
      image: d.image,
      phone: "01900000000",
      bio: d.bio,
      status: "active",
    });
    await Doctor.create({
      userId: user._id,
      name: d.name,
      department: d.department,
      specialty: d.specialty,
      bmdc: d.bmdc,
      fee: d.fee,
      clinic: d.clinic,
      city: d.city,
      image: d.image,
      rating: 0,
      reviews: 0,
      experience: d.experience,
      verified: false,
      status: "pending",
      bio: d.bio,
    });
  }

  // Demo patient + extra patients for realistic queues/history.
  const demoPatient = await User.create({
    name: "Jasim Uddin",
    email: "patient@carenova.health",
    password: patientPass,
    role: "patient",
    image: img("photo-1500648767791-00dcc994a43e"),
    phone: "01712345678",
    bio: "Demo patient account for CareNova.",
    status: "active",
  });
  const extraPatients = [];
  for (const p of [
    { name: "Rahima Khatun", email: "rahima.khatun@gmail.com", phone: "01812345678" },
    { name: "Fatema Begum", email: "fatema.begum@gmail.com", phone: "01912345678" },
    { name: "Abdul Kader", email: "abdul.kader@gmail.com", phone: "01612345678" },
    { name: "Sharmin Akter", email: "sharmin.akter@gmail.com", phone: "01512345678" },
  ]) {
    extraPatients.push(
      await User.create({ ...p, password: patientPass, role: "patient", status: "active" })
    );
  }
  const allPatients = [demoPatient, ...extraPatients];

  // Upcoming slots: next 7 days, several per verified doctor, mixed modes.
  const upcomingSlotsByDoctor = new Map<string, any[]>();
  for (let di = 0; di < doctorDocs.length; di++) {
    const doctor = doctorDocs[di];
    const mine: any[] = [];
    for (let day = 0; day < 7; day++) {
      for (let t = 0; t < 3; t++) {
        const [startTime, endTime] = SLOT_TIMES[(di + day + t) % SLOT_TIMES.length];
        const slot = await Slot.create({
          doctorId: doctor._id,
          date: todayStr(day),
          startTime,
          endTime,
          fee: doctor.fee,
          mode: (di + day + t) % 2 === 0 ? "Online" : "In-Person",
          status: "available",
        });
        mine.push(slot);
      }
    }
    upcomingSlotsByDoctor.set(doctor._id.toString(), mine);
  }

  const farhana = doctorDocs[0];
  const nusrat = doctorDocs[2];
  const sadia = doctorDocs[4];

  async function bookSlot(
    patient: any,
    doctor: any,
    slot: any,
    status: string,
    paymentStatus: string,
    symptoms: string,
    history: string,
    createdAt?: Date,
    prescription?: { diagnosis: string; medicines: string; notes: string }
  ) {
    slot.status = status === "Cancelled" ? "available" : "booked";
    await slot.save();
    const appointment = await Appointment.create({
      bookingRef: nextRef(),
      patientId: patient._id,
      patientName: patient.name,
      doctorId: doctor._id,
      doctorName: doctor.name,
      department: doctor.department,
      slotId: slot._id,
      date: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      mode: slot.mode,
      fee: slot.fee,
      status,
      paymentStatus,
      symptoms,
      history,
      ...(prescription ? { prescription: { ...prescription, createdAt: createdAt || new Date() } } : {}),
      ...(createdAt ? { createdAt, updatedAt: createdAt } : {}),
    });
    if (paymentStatus === "Paid") {
      await Transaction.create({
        transactionId: `CN-TXN-SEED-${appointment.bookingRef}`,
        appointmentId: appointment._id,
        bookingRef: appointment.bookingRef,
        patientId: patient._id,
        amount: slot.fee,
        status: "Paid",
        gateway: "SSLCommerz",
        paidAt: createdAt || new Date(),
        ...(createdAt ? { createdAt } : {}),
      });
    }
    return appointment;
  }

  // Historical completed appointments across the last 5 months
  // (feeds operator + admin analytics charts).
  const historyNotes: Array<[string, string]> = [
    ["Chest tightness while climbing stairs", "Hypertension for 3 years, on Amlodipine 5mg"],
    ["High blood pressure readings at home", "Family history of heart disease"],
    ["Palpitations at night", "No previous cardiac history"],
    ["Follow-up after ECG report", "Diabetes type 2, controlled"],
    ["Shortness of breath on exertion", "Smoker, quit 2 years ago"],
  ];
  for (let monthsAgo = 4; monthsAgo >= 0; monthsAgo--) {
    const perMonth = 2 + (4 - monthsAgo); // growing volume: 2,3,4,5,6
    for (let i = 0; i < perMonth; i++) {
      const when = new Date();
      when.setMonth(when.getMonth() - monthsAgo);
      when.setDate(3 + i * 4);
      when.setHours(18, 30, 0, 0);
      if (when.getTime() > Date.now()) when.setTime(Date.now() - 86400000);
      const doctor = i % 3 === 2 ? doctorDocs[(i + monthsAgo) % doctorDocs.length] : farhana;
      const slot = await Slot.create({
        doctorId: doctor._id,
        date: when.toISOString().slice(0, 10),
        startTime: "18:30",
        endTime: "19:00",
        fee: doctor.fee,
        mode: i % 2 === 0 ? "Online" : "In-Person",
        status: "booked",
      });
      const [symptoms, history] = historyNotes[(i + monthsAgo) % historyNotes.length];
      await bookSlot(
        allPatients[(i + monthsAgo) % allPatients.length],
        doctor,
        slot,
        "Completed",
        "Paid",
        symptoms,
        history,
        when,
        doctor._id.equals(farhana._id)
          ? {
              diagnosis: "Stage 1 hypertension, otherwise stable cardiac function.",
              medicines: "Amlodipine 5mg — 1 tablet daily after breakfast; Ecosprin 75mg — 1 tablet daily.",
              notes: "Low-salt diet, 30 minutes walking daily, review BP log after 4 weeks.",
            }
          : undefined
      );
    }
  }

  // Demo patient: one completed+paid visit with prescription (past).
  const pastWhen = new Date(Date.now() - 9 * 86400000);
  const pastSlot = await Slot.create({
    doctorId: farhana._id,
    date: pastWhen.toISOString().slice(0, 10),
    startTime: "18:30",
    endTime: "19:00",
    fee: farhana.fee,
    mode: "Online",
    status: "booked",
  });
  await bookSlot(
    demoPatient,
    farhana,
    pastSlot,
    "Completed",
    "Paid",
    "Occasional chest discomfort and high BP readings (150/95)",
    "Hypertension diagnosed last year; father had a heart attack at 58.",
    pastWhen,
    {
      diagnosis: "Uncontrolled hypertension; ECG within normal limits.",
      medicines: "Losartan 50mg — 1 tablet daily in the morning; Amlodipine 5mg — 1 tablet at night.",
      notes: "Check BP twice daily for 2 weeks, reduce salt and fried food, follow-up in 1 month.",
    }
  );

  // Demo patient: upcoming confirmed+paid (Nusrat) and pending+unpaid (Sadia).
  const nusratSlots = upcomingSlotsByDoctor.get(nusrat._id.toString())!;
  await bookSlot(
    demoPatient,
    nusrat,
    nusratSlots[4],
    "Confirmed",
    "Paid",
    "My 4-year-old son has had fever and cough for two days",
    "Vaccinations up to date; no known allergies.",
    new Date(Date.now() - 3600000)
  );
  const sadiaSlots = upcomingSlotsByDoctor.get(sadia._id.toString())!;
  const pendingAppointment = await bookSlot(
    demoPatient,
    sadia,
    sadiaSlots[7],
    "Pending",
    "Unpaid",
    "Persistent fatigue and frequent thirst for three weeks",
    "Family history of diabetes; last blood sugar check 1 year ago.",
    new Date(Date.now() - 1800000)
  );
  await Transaction.create({
    transactionId: `CN-TXN-SEED-${pendingAppointment.bookingRef}`,
    appointmentId: pendingAppointment._id,
    bookingRef: pendingAppointment.bookingRef,
    patientId: demoPatient._id,
    amount: pendingAppointment.fee,
    status: "Pending",
    gateway: "SSLCommerz",
  });

  // A few more upcoming bookings so queues look alive (some slots booked).
  const farhanaSlots = upcomingSlotsByDoctor.get(farhana._id.toString())!;
  await bookSlot(
    extraPatients[0],
    farhana,
    farhanaSlots[1],
    "Confirmed",
    "Paid",
    "Father's cardiology follow-up after stent placement",
    "Stent placed in 2025; on blood thinners.",
    new Date(Date.now() - 7200000)
  );
  await bookSlot(
    extraPatients[1],
    farhana,
    farhanaSlots[5],
    "Pending",
    "Unpaid",
    "Irregular heartbeat noticed on smartwatch",
    "No medication currently.",
    new Date(Date.now() - 5400000)
  );
  await bookSlot(
    extraPatients[2],
    doctorDocs[1],
    upcomingSlotsByDoctor.get(doctorDocs[1]._id.toString())![2],
    "Cancelled",
    "Unpaid",
    "Migraine attacks twice a week",
    "Tried paracetamol with little relief.",
    new Date(Date.now() - 86400000)
  );

  // Reviews (also feed operator average-rating aggregation).
  const reviewData: Array<[any, any, number, string]> = [
    [farhana, demoPatient, 5, "Dr. Farhana explained my BP problem clearly and the prescription worked within two weeks."],
    [farhana, extraPatients[0], 5, "Very caring doctor. Online consultation felt just like visiting the chamber."],
    [farhana, extraPatients[1], 4, "Good experience overall, appointment started five minutes late but worth it."],
    [nusrat, demoPatient, 5, "Wonderful with children. My son's fever came down the next day."],
    [sadia, extraPatients[3], 5, "Listened patiently to all my symptoms and gave a clear treatment plan."],
    [doctorDocs[1], extraPatients[2], 5, "Migraine frequency dropped a lot after following Dr. Tanvir's advice."],
  ];
  for (const [doctor, patient, rating, comment] of reviewData) {
    await Review.create({
      doctorId: doctor._id,
      patientId: patient._id,
      patientName: patient.name,
      rating,
      comment,
    });
  }

  // Demo patient wishlist.
  await Wishlist.create([
    { patientId: demoPatient._id, doctorId: farhana._id },
    { patientId: demoPatient._id, doctorId: nusrat._id },
  ]);

  console.log(
    `[seed] Seeded ${DEPARTMENTS.length} departments, ${VERIFIED_DOCTORS.length} verified doctors, ${PENDING_DOCTORS.length} pending doctors, demo admin/doctor/patient accounts.`
  );
}

/** Auto-seed only when the database is empty (safe on every boot). */
export async function seedIfEmpty(): Promise<void> {
  const count = await User.countDocuments();
  if (count === 0) {
    console.log("[seed] Empty database detected — seeding CareNova demo data...");
    await seedAll();
  } else {
    console.log(`[seed] Database already has ${count} users — skipping auto-seed.`);
  }
}
