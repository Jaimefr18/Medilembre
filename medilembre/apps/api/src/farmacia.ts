import { randomBytes } from "node:crypto";
import {
  CustomerInput,
  ProductInput,
  ProductPatch,
  ReservationDecision,
  type ReservationStatus,
  reserveSources,
} from "@medilembre/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { checkPassword, csrfGuard, sha } from "./auth.js";
import { generateCode } from "./codes.js";
import { pool, withTenant } from "./db.js";
import { env } from "./env.js";

const PH_COOKIE = "ml_ph";
const SESSION_DAYS = 7;

/** O que o guard do S1 tem de pôr em `req.pharmacy` (único ponto de acoplamento com o login da farmácia). */
export type PharmacyIdentity = { pharmacyId: string; userId?: string };
export type Guard = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown> | unknown;

const Login = z.object({
  email: z.string().trim().toLowerCase().email().max(120),
  password: z.string().min(1).max(128),
});

declare module "fastify" {
  interface FastifyRequest {
    staff?: { userId: string; pharmacyId: string; name: string };
    pharmacy?: PharmacyIdentity;
  }
}

// Rate limit por identificador: 5 tentativas por 10 min por email.
// Limite alto por IP (60 tentativas por 10 min) para suportar CGNAT angolano (Unitel/Africell/Movicel),
// onde dezenas de utilizadores partilham o mesmo endereço IP público.
const IP_WINDOW_MS = 10 * 60 * 1000;
const IP_MAX_ATTEMPTS = 60;
const ipAttempts = new Map<string, { count: number; resetAt: number }>();

export async function ipRateLimitGuard(req: FastifyRequest, reply: FastifyReply) {
  const ip = req.ip || "unknown";
  const now = Date.now();
  const rec = ipAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    if (ipAttempts.size > 5000) {
      for (const [k, v] of ipAttempts) {
        if (now > v.resetAt) ipAttempts.delete(k);
      }
    }
    ipAttempts.set(ip, { count: 1, resetAt: now + IP_WINDOW_MS });
    return;
  }
  rec.count += 1;
  if (rec.count > IP_MAX_ATTEMPTS) {
    return reply.code(429).send({
      statusCode: 429,
      error: "Too Many Requests",
      message: "Muitas tentativas a partir desta rede. Tente novamente mais tarde.",
    });
  }
}

export function _resetIpRateLimitsForTesting() {
  ipAttempts.clear();
}

const loginRateLimit = {
  preHandler: [ipRateLimitGuard],
  config: {
    rateLimit: {
      max: 5,
      timeWindow: "10 minutes",
      hook: "preHandler" as const,
      keyGenerator: (req: FastifyRequest) => {
        const b = req.body as { email?: string } | undefined;
        const email = b?.email?.trim().toLowerCase();
        return email ? `ph_login:${email}` : `ph_login_ip:${req.ip}`;
      },
      errorResponseBuilder: () => ({
        statusCode: 429,
        error: "Too Many Requests",
        message: "Demasiadas tentativas de início de sessão. Tente novamente em 10 minutos.",
      }),
    },
  },
};

/** Guard do S1: valida cookie `ml_ph` e define `req.staff` e `req.pharmacy`. */
export async function requirePharmacy(req: FastifyRequest, reply: FastifyReply) {
  const t = req.cookies[PH_COOKIE];
  if (!t) return reply.code(401).send({ error: "sessão em falta" });
  // `sessions` e `pharmacy_users` não têm RLS (são lidas antes de haver tenant).
  const r = await pool.query(
    `select u.id, u.pharmacy_id, u.name
       from sessions s join pharmacy_users u on u.id = s.user_id
      where s.id = $1 and s.expires_at > now()`,
    [sha(t).toString("hex")],
  );
  if (!r.rows[0]) {
    reply.clearCookie(PH_COOKIE, { path: "/api/farmacia" });
    return reply.code(401).send({ error: "sessão expirada" });
  }
  req.staff = { userId: r.rows[0].id, pharmacyId: r.rows[0].pharmacy_id, name: r.rows[0].name };
  req.pharmacy = { pharmacyId: r.rows[0].pharmacy_id, userId: r.rows[0].id };
}

/** Rotas de autenticação da farmácia (S1). */
export async function pharmacyRoutes(app: FastifyInstance) {
  app.addHook("onRequest", csrfGuard);

  app.post("/auth/login", loginRateLimit, async (req, reply) => {
    const b = Login.parse(req.body);
    const r = await pool.query(
      "select id, pharmacy_id, password_hash from pharmacy_users where email = $1",
      [b.email],
    );
    const u = r.rows[0];
    if (!(await checkPassword(u?.password_hash, b.password))) {
      return reply.code(401).send({ error: "email ou senha incorretos" });
    }
    const token = randomBytes(32).toString("base64url");
    await pool.query(
      "insert into sessions (id, user_id, expires_at) values ($1, $2, now() + make_interval(days => $3))",
      [sha(token).toString("hex"), u.id, SESSION_DAYS],
    );
    reply.setCookie(PH_COOKIE, token, {
      httpOnly: true,
      sameSite: "strict",
      secure: env.production,
      path: "/api/farmacia", // o cookie do painel nunca viaja nas rotas do cliente
      maxAge: SESSION_DAYS * 86400,
    });
    return { ok: true };
  });

  app.post("/auth/logout", async (req, reply) => {
    const t = req.cookies[PH_COOKIE];
    if (t) await pool.query("delete from sessions where id = $1", [sha(t).toString("hex")]);
    reply.clearCookie(PH_COOKIE, { path: "/api/farmacia" });
    return { ok: true };
  });

  app.get("/auth/me", { preHandler: requirePharmacy }, async (req) =>
    withTenant(req.staff!.pharmacyId, async (c) => {
      const p = await c.query("select name from pharmacies");
      return { user: req.staff!.name, pharmacy: p.rows[0]?.name ?? "" };
    }),
  );
}

// ---------- S2: rotas do painel da farmácia ----------
const ph = (req: FastifyRequest) => req.pharmacy!;
/** Toda a BD é acedida SEMPRE com a farmácia da sessão. Nunca se aceita pharmacyId do cliente. */
const tenant = <T>(req: FastifyRequest, fn: Parameters<typeof withTenant<T>>[1]) =>
  withTenant(ph(req).pharmacyId, fn);

const Id = z.object({ id: z.string().uuid() });
const CODE_DAYS = 7;
const RESET_HOURS = 24;
const PG_UNIQUE = "23505";
const isUnique = (e: unknown) => (e as { code?: string })?.code === PG_UNIQUE;
const noStore = (reply: FastifyReply) => reply.header("cache-control", "no-store");
const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: "1 minute" } } });

export async function farmaciaRoutes(app: FastifyInstance, opts: { guard: Guard }) {
  app.addHook("onRequest", csrfGuard);
  app.addHook("preHandler", opts.guard);

  // ---------- Clientes ----------
  app.get("/customers", async (req) => {
    const { q } = z.object({ q: z.string().trim().max(80).optional() }).parse(req.query);
    return tenant(
      req,
      async (c) =>
        (
          await c.query(
            `select c.id, c.name, c.phone, c.email, c.status,
                  exists (select 1 from customer_logins l where l.customer_id = c.id) as "hasLogin"
             from customers c
            where c.name <> '(removido)'
              and ($1::text is null or c.name ilike '%' || $1 || '%' or c.phone like '%' || $1 || '%')
            order by c.name limit 200`,
            [q || null],
          )
        ).rows,
    );
  });

  app.post("/customers", async (req, reply) => {
    const b = CustomerInput.parse(req.body);
    try {
      const row = await tenant(
        req,
        async (c) =>
          (
            await c.query(
              `insert into customers (pharmacy_id, name, phone, email)
             values ($1,$2,$3,$4) returning id, name, phone, email, status, false as "hasLogin"`,
              [ph(req).pharmacyId, b.name, b.phone ?? null, b.email ?? null],
            )
          ).rows[0],
      );
      return reply.code(201).send(row);
    } catch (e) {
      if (isUnique(e))
        return reply.code(409).send({ error: "esse telemóvel já está registado nesta farmácia" });
      throw e;
    }
  });

  // ---------- Códigos de ativação (QR) ----------
  /** Cria um código de uso único. Só o hash fica guardado; o código em claro sai UMA vez, nesta resposta. */
  async function issueCode(
    req: FastifyRequest,
    customerId: string,
    kind: "activate" | "reset",
  ): Promise<{ error: 404 | 409 } | { code: string; expiresAt: Date }> {
    const pharmacyId = ph(req).pharmacyId;
    return tenant(req, async (c) => {
      // RLS: só encontra clientes da farmácia da sessão (a tabela activation_codes não tem RLS).
      const cust = await c.query(
        `select c.id, exists (select 1 from customer_logins l where l.customer_id = c.id) as has_login
           from customers c where c.id = $1`,
        [customerId],
      );
      const row = cust.rows[0];
      if (!row) return { error: 404 as const };
      if (kind === "activate" && row.has_login) return { error: 409 as const };
      if (kind === "reset" && !row.has_login) return { error: 409 as const };

      await c.query(
        "delete from activation_codes where customer_id = $1 and pharmacy_id = $2 and kind = $3 and used_at is null",
        [customerId, pharmacyId, kind],
      );
      const code = generateCode();
      const expires = kind === "activate" ? `${CODE_DAYS} days` : `${RESET_HOURS} hours`;
      const r = await c.query(
        `insert into activation_codes (code_hash, customer_id, pharmacy_id, kind, expires_at)
         values ($1,$2,$3,$4, now() + $5::interval) returning expires_at`,
        [sha(code), customerId, pharmacyId, kind, expires],
      );
      return { code, expiresAt: r.rows[0].expires_at as Date };
    });
  }

  const codeErrors = (kind: "activate" | "reset") =>
    ({
      404: "cliente não encontrado",
      409:
        kind === "activate"
          ? "este cliente já tem conta; use a recuperação de senha"
          : "este cliente ainda não ativou a conta",
    }) as const;

  app.post("/codes", limit(30), async (req, reply) => {
    const { customerId } = z.object({ customerId: z.string().uuid() }).parse(req.body);
    const out = await issueCode(req, customerId, "activate");
    if ("error" in out)
      return reply.code(out.error).send({ error: codeErrors("activate")[out.error] });
    noStore(reply);
    return out;
  });

  // ---------- Esqueci a senha (a farmácia emite um código de redefinição) ----------
  app.post("/reset-password", limit(15), async (req, reply) => {
    const { customerId } = z.object({ customerId: z.string().uuid() }).parse(req.body);
    const out = await issueCode(req, customerId, "reset");
    if ("error" in out)
      return reply.code(out.error).send({ error: codeErrors("reset")[out.error] });
    noStore(reply);
    return out;
  });

  // ---------- Reservas ----------
  const RStatus = z.enum(["pendente", "confirmada", "recusada", "cancelada"]);

  app.get("/reservations", async (req) => {
    const { status } = z.object({ status: RStatus.optional() }).parse(req.query);
    return tenant(req, async (c) => {
      const items = (
        await c.query(
          `select r.id, r.status, r.created_at as "createdAt", r.decided_at as "decidedAt",
                  c.id as "customerId", c.name as "customerName", c.phone as "customerPhone",
                  p.id as "productId", p.name as "productName", p.pack as "productPack"
             from client_reservations r
             join customers c on c.id = r.customer_id
             join pharmacy_products p on p.id = r.product_id
            where ($1::text is null or r.status = $1)
            order by (r.status = 'pendente') desc, r.created_at desc limit 200`,
          [status ?? null],
        )
      ).rows;
      const pending = (
        await c.query("select count(*)::int n from client_reservations where status = 'pendente'")
      ).rows[0].n;
      return { items, pending };
    });
  });

  app.patch("/reservations/:id", async (req, reply) => {
    const { id } = Id.parse(req.params);
    const { status } = ReservationDecision.parse(req.body);
    const to = status as ReservationStatus;
    const result = await tenant(req, async (c) => {
      const up = await c.query(
        `update client_reservations set status = $2, decided_at = now(), decided_by = $3
          where id = $1 and status = any($4::text[]) returning id, status`,
        [id, to, ph(req).userId ?? null, reserveSources(to)],
      );
      if (up.rows[0]) return { row: up.rows[0] };
      const cur = await c.query("select status from client_reservations where id = $1", [id]);
      return { current: cur.rows[0]?.status as string | undefined };
    });
    if ("row" in result) return result.row;
    if (!result.current) return reply.code(404).send({ error: "reserva não encontrada" });
    return reply.code(409).send({ error: `transição inválida: ${result.current} → ${to}` });
  });

  // ---------- Produtos ----------
  app.get("/products", async (req) =>
    tenant(
      req,
      async (c) =>
        (
          await c.query(
            "select id, name, pack, active from pharmacy_products order by active desc, name",
          )
        ).rows,
    ),
  );

  app.post("/products", async (req, reply) => {
    const b = ProductInput.parse(req.body);
    const row = await tenant(
      req,
      async (c) =>
        (
          await c.query(
            "insert into pharmacy_products (pharmacy_id, name, pack) values ($1,$2,$3) returning id, name, pack, active",
            [ph(req).pharmacyId, b.name, b.pack],
          )
        ).rows[0],
    );
    return reply.code(201).send(row);
  });

  app.patch("/products/:id", async (req, reply) => {
    const { id } = Id.parse(req.params);
    const b = ProductPatch.parse(req.body);
    const row = await tenant(
      req,
      async (c) =>
        (
          await c.query(
            `update pharmacy_products set name = coalesce($2, name), pack = coalesce($3, pack), active = coalesce($4, active)
            where id = $1 returning id, name, pack, active`,
            [id, b.name ?? null, b.pack ?? null, b.active ?? null],
          )
        ).rows[0],
    );
    return row ?? reply.code(404).send({ error: "produto não encontrado" });
  });

  /** "Apagar" = desativar: as reservas existentes referenciam o produto. */
  app.delete("/products/:id", async (req, reply) => {
    const { id } = Id.parse(req.params);
    const n = await tenant(
      req,
      async (c) =>
        (await c.query("update pharmacy_products set active = false where id = $1", [id])).rowCount,
    );
    return n ? { ok: true } : reply.code(404).send({ error: "produto não encontrado" });
  });

  // ---------- Adesão (últimos N dias) ----------
  app.get("/adherence", async (req) => {
    const { days } = z
      .object({ days: z.coerce.number().int().min(1).max(30).default(7) })
      .parse(req.query);
    return tenant(req, async (c) => {
      const rows = (
        await c.query(
          `with tz as (select timezone as z from pharmacies limit 1),
                now_l as (select (now() at time zone (select z from tz)) as ts),
                days as (select d::date as d
                           from now_l, generate_series(ts::date - ($1::int - 1), ts::date, interval '1 day') d),
                exp as (
                  select r.customer_id, count(*)::int as n
                    from client_reminders r cross join days cross join now_l
                   where r.active
                     and days.d >= greatest(r.start_date, (r.created_at at time zone (select z from tz))::date)
                     and (r.end_date is null or days.d <= r.end_date)
                     and (days.d < now_l.ts::date or r.at_time <= now_l.ts::time)
                   group by r.customer_id),
                tk as (
                  select l.customer_id, count(*)::int as n
                    from dose_logs l cross join now_l
                   where l.day >= now_l.ts::date - ($1::int - 1)
                   group by l.customer_id)
          select c.id as "customerId", c.name,
                 coalesce(exp.n, 0) as expected,
                 least(coalesce(tk.n, 0), coalesce(exp.n, 0)) as taken
            from customers c
            left join exp on exp.customer_id = c.id
            left join tk on tk.customer_id = c.id
           where c.name <> '(removido)'
           order by c.name`,
          [days],
        )
      ).rows as { customerId: string; name: string; expected: number; taken: number }[];
      const rate = (t: number, e: number) => (e ? Math.round((t * 100) / e) : null);
      const customers = rows.map((r) => ({ ...r, rate: rate(r.taken, r.expected) }));
      const expected = rows.reduce((s, r) => s + r.expected, 0);
      const taken = rows.reduce((s, r) => s + r.taken, 0);
      return { days, customers, totals: { expected, taken, rate: rate(taken, expected) } };
    });
  });
}
