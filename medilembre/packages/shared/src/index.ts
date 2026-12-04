import { z } from "zod";

export const TimeHHmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const DateYmd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const PlanItemInput = z.object({
  medication: z.string().min(1).max(120),
  dosage: z.string().max(120).optional(),
  timesLocal: z.array(TimeHHmm).min(1).max(8),
});

export const ReminderInput = z
  .object({
    name: z.string().trim().min(1).max(80),
    dose: z.string().trim().max(80).default(""),
    times: z
      .array(TimeHHmm)
      .min(1)
      .max(8)
      .refine((arr) => new Set(arr).size === arr.length, "horários duplicados"),
    startDate: DateYmd.default(() => new Date().toISOString().slice(0, 10)),
    endDate: DateYmd.nullable().default(null),
  })
  .refine((d) => !d.endDate || d.endDate >= d.startDate, {
    message: "data de fim deve ser igual ou posterior à data de início",
    path: ["endDate"],
  });

export const PushSubscriptionInput = z.object({
  endpoint: z.string().url(),
  keys: z.object({ p256dh: z.string(), auth: z.string() }),
});

// Notificação discreta: o detalhe só aparece ao abrir a app.
export const NOTIFICATION_TEXT = { title: "MediLembre", body: "Hora do seu lembrete" } as const;

// ---------- S2: painel da farmácia ----------
export { CONSENT_TEXT, CONSENT_TYPE, CONSENT_VERSION } from "./consent";

const Phone = z
  .string()
  .trim()
  .transform((s) => s.replace(/\D/g, ""))
  .transform((d) => (d.length === 9 ? `244${d}` : d))
  .refine((d) => /^\d{9,15}$/.test(d), "telemóvel inválido")
  .transform((d) => `+${d}`);

export const CustomerInput = z.object({
  name: z.string().trim().min(2).max(120),
  phone: Phone.optional(),
  email: z.string().trim().toLowerCase().email().max(120).optional(),
});

export const ProductInput = z.object({
  name: z.string().trim().min(1).max(80),
  pack: z.string().trim().max(80).default(""),
});
export const ProductPatch = ProductInput.partial().extend({ active: z.boolean().optional() });

export const ReservationDecision = z.object({
  status: z.enum(["confirmada", "recusada", "cancelada"]),
});
export const CustomerIdInput = z.object({ customerId: z.string().uuid() });
export const ResetPasswordInput = z.object({
  code: z.string().min(4).max(16),
  password: z.string().min(8, "mínimo 8 caracteres").max(128),
});

export type ReservationStatus = "pendente" | "confirmada" | "recusada" | "cancelada";

const RESERVATION_TRANSITIONS: Record<ReservationStatus, ReservationStatus[]> = {
  pendente: ["confirmada", "recusada"],
  confirmada: ["cancelada"],
  recusada: [],
  cancelada: [],
};

export const canReserveTransition = (from: ReservationStatus, to: ReservationStatus) =>
  RESERVATION_TRANSITIONS[from].includes(to);
/** Estados de origem a partir dos quais `to` é permitido (usado no UPDATE condicional). */
export const reserveSources = (to: ReservationStatus) =>
  (Object.keys(RESERVATION_TRANSITIONS) as ReservationStatus[]).filter((f) =>
    canReserveTransition(f, to),
  );
