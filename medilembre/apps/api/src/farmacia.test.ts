import { createHash } from "node:crypto";
import cookie from "@fastify/cookie";
import { CONSENT_TYPE, CONSENT_VERSION } from "@medilembre/shared";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { clientRoutes } from "./client.js";
import { pool } from "./db.js";
import { farmaciaRoutes, pharmacyRoutes, requirePharmacy } from "./farmacia.js";

const ALFA = "11111111-1111-1111-1111-111111111111";
const BETA = "22222222-2222-2222-2222-222222222222";
const hasDb = Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL_ADMIN);
const RUN = `T2${Date.now().toString(36)}`;
let seq = 0;
const uniq = () => ++seq;
const phone = () => `9${String(Date.now() % 1e7).padStart(7, "0")}${uniq() % 10}`.slice(0, 9);
const ident = () => `24${uniq()}${Date.now().toString().slice(-8)}`.slice(0, 12);

describe.skipIf(!hasDb)("S2 · painel da farmácia", () => {
  let app: FastifyInstance;
  let admin: pg.Pool;

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: process.env.DATABASE_URL_ADMIN, max: 2 });
    app = Fastify();
    app.register(cookie);
    app.setErrorHandler((err, _req, reply) => {
      if (err instanceof z.ZodError) return reply.code(400).send({ error: err.flatten() });
      return reply.code(500).send({ error: String(err) });
    });
    await app.register(clientRoutes, { prefix: "/api" });
    // Guard de teste: o do S1 põe `req.pharmacy` a partir da sessão; aqui vem de um cabeçalho.
    await app.register(farmaciaRoutes, {
      prefix: "/api/farmacia",
      guard: async (req, reply) => {
        const id = req.headers["x-test-pharmacy"];
        if (!id) return reply.code(401).send({ error: "sem sessão" });
        (req as unknown as { pharmacy: unknown }).pharmacy = { pharmacyId: id };
      },
    });
    await app.ready();
  });

  afterAll(async () => {
    await admin.query("delete from customers where name like $1", [`${RUN}%`]);
    await admin.query(
      "delete from client_reservations where product_id in (select id from pharmacy_products where name like $1)",
      [`${RUN}%`],
    );
    await admin.query("delete from pharmacy_products where name like $1", [`${RUN}%`]);
    await admin.end();
    await app.close();
    await pool.end();
  });

  const call = (
    pharmacy: string | null,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: unknown,
    cookies?: Record<string, string>,
  ) =>
    app.inject({
      method,
      url,
      payload: payload as object | undefined,
      cookies,
      headers: { "x-ml": "1", ...(pharmacy ? { "x-test-pharmacy": pharmacy } : {}) },
    });
  const F = (p: string, m: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown) =>
    call(p, m, `/api/farmacia${url}`, body);

  const newCustomer = async (pharmacy = ALFA, label = "c") => {
    const r = await F(pharmacy, "POST", "/customers", {
      name: `${RUN}-${label}-${uniq()}`,
      phone: phone(),
    });
    expect(r.statusCode).toBe(201);
    return r.json() as { id: string; name: string; phone: string };
  };
  const issue = async (customerId: string, pharmacy = ALFA) => {
    const r = await F(pharmacy, "POST", "/codes", { customerId });
    expect(r.statusCode).toBe(200);
    return r.json() as { code: string; expiresAt: string };
  };
  const activate = (code: string, identifier = ident(), extra: object = {}) =>
    call(null, "POST", "/api/auth/activate", {
      code,
      identifier,
      password: "senha-forte-1",
      consent: true,
      consentVersion: CONSENT_VERSION,
      ...extra,
    });
  const sid = (res: { cookies: { name: string; value: string }[] }) =>
    res.cookies.find((c) => c.name === "ml_sid")?.value as string;
  /** Cliente com conta ativa (ativado por código), devolve cookie e identificador. */
  const activeCustomer = async (pharmacy = ALFA) => {
    const c = await newCustomer(pharmacy);
    const { code } = await issue(c.id, pharmacy);
    const identifier = ident();
    const a = await activate(code, identifier);
    expect(a.statusCode).toBe(200);
    return { ...c, identifier, sid: sid(a) };
  };

  // ---------- #9 customers ----------
  it("sem sessão de farmácia -> 401", async () => {
    expect((await F(null as unknown as string, "GET", "/customers")).statusCode).toBe(401);
  });

  it("cria e lista clientes; a outra farmácia nunca os vê", async () => {
    const c = await newCustomer(ALFA, "iso");
    const a = (await F(ALFA, "GET", "/customers")).json() as { id: string }[];
    const b = (await F(BETA, "GET", "/customers")).json() as { id: string }[];
    expect(a.some((x) => x.id === c.id)).toBe(true);
    expect(b.some((x) => x.id === c.id)).toBe(false);
  });

  it("ignora pharmacyId vindo no corpo (autorização só pela sessão)", async () => {
    const r = await F(ALFA, "POST", "/customers", {
      name: `${RUN}-inj-${uniq()}`,
      phone: phone(),
      pharmacyId: BETA,
    });
    expect(r.statusCode).toBe(201);
    const id = r.json().id as string;
    const b = (await F(BETA, "GET", "/customers")).json() as { id: string }[];
    expect(b.some((x) => x.id === id)).toBe(false);
    const row = (await admin.query("select pharmacy_id from customers where id = $1", [id]))
      .rows[0];
    expect(row.pharmacy_id).toBe(ALFA);
  });

  it("valida dados e rejeita telemóvel repetido na mesma farmácia (409)", async () => {
    expect((await F(ALFA, "POST", "/customers", { name: "x" })).statusCode).toBe(400);
    expect(
      (await F(ALFA, "POST", "/customers", { name: `${RUN}-bad`, phone: "12" })).statusCode,
    ).toBe(400);
    const c = await newCustomer();
    const dup = await F(ALFA, "POST", "/customers", { name: `${RUN}-dup`, phone: c.phone });
    expect(dup.statusCode).toBe(409);
    // mas outra farmácia pode ter o mesmo número
    const other = await F(BETA, "POST", "/customers", { name: `${RUN}-other`, phone: c.phone });
    expect(other.statusCode).toBe(201);
  });

  it("pesquisa por nome", async () => {
    const c = await newCustomer(ALFA, "pesq");
    const r = (await F(ALFA, "GET", `/customers?q=${encodeURIComponent(c.name)}`)).json() as {
      id: string;
    }[];
    expect(r.map((x) => x.id)).toEqual([c.id]);
  });

  // ---------- #10 códigos ----------
  it("código: uso único, só o hash fica guardado, expira em ~7 dias", async () => {
    const c = await newCustomer();
    const { code, expiresAt } = await issue(c.id);
    expect(code).toMatch(/^[A-Z2-9]{8}$/);
    const rows = (
      await admin.query(
        "select code_hash, expires_at, kind, pharmacy_id from activation_codes where customer_id = $1",
        [c.id],
      )
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].code_hash.equals(createHash("sha256").update(code).digest())).toBe(true);
    expect(rows[0].kind).toBe("activate");
    expect(rows[0].pharmacy_id).toBe(ALFA);
    const days = (new Date(expiresAt).getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
    expect((await activate(code)).statusCode).toBe(200);
    expect((await activate(code)).statusCode).toBe(400); // já usado
  });

  it("código de outra farmácia: 404 (validação de tenant)", async () => {
    const c = await newCustomer(ALFA);
    const r = await F(BETA, "POST", "/codes", { customerId: c.id });
    expect(r.statusCode).toBe(404);
    const n = (
      await admin.query("select count(*)::int n from activation_codes where customer_id = $1", [
        c.id,
      ])
    ).rows[0].n;
    expect(n).toBe(0);
  });

  it("código expirado e código substituído -> 400; cliente com conta -> 409", async () => {
    const c = await newCustomer();
    const first = await issue(c.id);
    const second = await issue(c.id); // invalida o anterior
    expect((await activate(first.code)).statusCode).toBe(400);
    await admin.query(
      "update activation_codes set expires_at = now() - interval '1 minute' where customer_id = $1",
      [c.id],
    );
    expect((await activate(second.code)).statusCode).toBe(400);
    const third = await issue(c.id);
    expect((await activate(third.code)).statusCode).toBe(200);
    expect((await F(ALFA, "POST", "/codes", { customerId: c.id })).statusCode).toBe(409);
  });

  // ---------- #16 consentimento ----------
  it("ativação grava o consentimento com versão e data; sem consentimento é recusada", async () => {
    const c = await newCustomer();
    const { code } = await issue(c.id);
    expect((await activate(code, ident(), { consent: false })).statusCode).toBe(400);
    expect((await activate(code, ident(), { consentVersion: "velha" })).statusCode).toBe(400);
    expect((await activate(code)).statusCode).toBe(200);
    const rows = (await admin.query("select * from consents where customer_id = $1", [c.id])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: CONSENT_TYPE,
      granted: true,
      version: CONSENT_VERSION,
      pharmacy_id: ALFA,
    });
    expect(Math.abs(Date.now() - new Date(rows[0].granted_at).getTime())).toBeLessThan(60_000);
  });

  // ---------- #13 409 ----------
  it("dois pedidos em corrida com o mesmo contacto: um 200 e um 409, nunca 500", async () => {
    for (let i = 0; i < 3; i++) {
      const [c1, c2] = [await newCustomer(), await newCustomer()];
      const [k1, k2] = [await issue(c1.id), await issue(c2.id)];
      const same = ident();
      const res = await Promise.all([activate(k1.code, same), activate(k2.code, same)]);
      expect(res.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const loser = res.find((r) => r.statusCode === 409)!;
      expect(loser.json().error).toMatch(/já tem conta/);
      expect(sid(loser) ?? "").toBe(""); // não deixa sessão (no máximo um cookie limpo)
    }
  });

  // ---------- #11 reservas ----------
  it("reservas: lista isolada, contador, decisão e transições válidas", async () => {
    const prod = (
      await F(ALFA, "POST", "/products", { name: `${RUN}-res`, pack: "cx 10" })
    ).json() as { id: string };
    const cust = await activeCustomer();
    const reserve = await call(
      null,
      "POST",
      "/api/reservations",
      { productId: prod.id },
      { ml_sid: cust.sid },
    );
    expect(reserve.statusCode).toBe(200);

    const list = (await F(ALFA, "GET", "/reservations")).json() as {
      items: { id: string; status: string; customerName: string }[];
      pending: number;
    };
    const mine = list.items.find((r) => r.customerName === cust.name)!;
    expect(mine.status).toBe("pendente");
    expect(list.pending).toBeGreaterThanOrEqual(1);
    const beta = (await F(BETA, "GET", "/reservations")).json() as { items: { id: string }[] };
    expect(beta.items.some((r) => r.id === mine.id)).toBe(false);

    expect(
      (await F(BETA, "PATCH", `/reservations/${mine.id}`, { status: "confirmada" })).statusCode,
    ).toBe(404);
    expect(
      (await F(ALFA, "PATCH", `/reservations/${mine.id}`, { status: "cancelada" })).statusCode,
    ).toBe(409); // pendente não cancela
    const ok = await F(ALFA, "PATCH", `/reservations/${mine.id}`, { status: "confirmada" });
    expect(ok.statusCode).toBe(200);
    expect(
      (await F(ALFA, "PATCH", `/reservations/${mine.id}`, { status: "recusada" })).statusCode,
    ).toBe(409);
    expect(
      (await F(ALFA, "PATCH", `/reservations/${mine.id}`, { status: "cancelada" })).statusCode,
    ).toBe(200);
    expect(
      (await F(ALFA, "PATCH", `/reservations/${mine.id}`, { status: "confirmada" })).statusCode,
    ).toBe(409);
    const row = (
      await admin.query("select decided_at from client_reservations where id = $1", [mine.id])
    ).rows[0];
    expect(row.decided_at).not.toBeNull();
    expect(
      (await F(ALFA, "PATCH", "/reservations/not-a-uuid", { status: "confirmada" })).statusCode,
    ).toBe(400);
    // filtro por estado
    const only = (await F(ALFA, "GET", "/reservations?status=cancelada")).json() as {
      items: { status: string }[];
    };
    expect(only.items.every((r) => r.status === "cancelada")).toBe(true);
  });

  // ---------- #12 produtos ----------
  it("produtos: CRUD validado, isolado por farmácia; desativado some do cliente", async () => {
    expect((await F(ALFA, "POST", "/products", { name: "" })).statusCode).toBe(400);
    const p = (
      await F(ALFA, "POST", "/products", { name: `${RUN}-prod`, pack: "cx 30" })
    ).json() as { id: string; active: boolean };
    expect(p.active).toBe(true);
    const upd = await F(ALFA, "PATCH", `/products/${p.id}`, { pack: "cx 60" });
    expect(upd.json()).toMatchObject({ pack: "cx 60", name: `${RUN}-prod` });
    expect((await F(BETA, "PATCH", `/products/${p.id}`, { name: "hack" })).statusCode).toBe(404);
    expect((await F(BETA, "DELETE", `/products/${p.id}`)).statusCode).toBe(404);
    expect(
      ((await F(BETA, "GET", "/products")).json() as { id: string }[]).some((x) => x.id === p.id),
    ).toBe(false);

    const cust = await activeCustomer();
    const visible = async () =>
      (
        (await call(null, "GET", "/api/products", undefined, { ml_sid: cust.sid })).json() as {
          id: string;
        }[]
      ).some((x) => x.id === p.id);
    expect(await visible()).toBe(true);
    expect((await F(ALFA, "DELETE", `/products/${p.id}`)).statusCode).toBe(200);
    expect(await visible()).toBe(false);
    expect(
      (await call(null, "POST", "/api/reservations", { productId: p.id }, { ml_sid: cust.sid }))
        .statusCode,
    ).toBe(409);
    // reativar
    expect((await F(ALFA, "PATCH", `/products/${p.id}`, { active: true })).json().active).toBe(
      true,
    );
  });

  // ---------- #8 adesão ----------
  it("adesão: totais dos últimos 7 dias só da farmácia autenticada", async () => {
    const cust = await activeCustomer();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Luanda" }).format(
      new Date(),
    );
    const mk = await call(
      null,
      "POST",
      "/api/reminders",
      { name: "Teste adesão", times: ["00:00"], startDate: today, endDate: null },
      { ml_sid: cust.sid },
    );
    expect(mk.statusCode).toBe(200);
    const rid = (mk.json() as { id: string }[])[0].id;

    const get = async (p: string) => {
      const j = (await F(p, "GET", "/adherence")).json() as {
        days: number;
        customers: { customerId: string; expected: number; taken: number; rate: number | null }[];
        totals: { expected: number; taken: number };
      };
      return j;
    };
    let a = await get(ALFA);
    expect(a.days).toBe(7);
    let me = a.customers.find((x) => x.customerId === cust.id)!;
    expect(me).toMatchObject({ expected: 1, taken: 0, rate: 0 });

    expect(
      (await call(null, "POST", `/api/reminders/${rid}/take`, undefined, { ml_sid: cust.sid }))
        .statusCode,
    ).toBe(200);
    a = await get(ALFA);
    me = a.customers.find((x) => x.customerId === cust.id)!;
    expect(me).toMatchObject({ expected: 1, taken: 1, rate: 100 });
    expect(a.totals.taken).toBeGreaterThanOrEqual(1);

    const b = await get(BETA);
    expect(b.customers.some((x) => x.customerId === cust.id)).toBe(false);
    expect((await F(ALFA, "GET", "/adherence?days=99")).statusCode).toBe(400);
  });

  // ---------- #5 reset ----------
  it("reset de senha: código de uso único, termina sessões, resposta segura", async () => {
    const cust = await activeCustomer();
    const semConta = await newCustomer();
    expect((await F(ALFA, "POST", "/reset-password", { customerId: semConta.id })).statusCode).toBe(
      409,
    );
    expect((await F(BETA, "POST", "/reset-password", { customerId: cust.id })).statusCode).toBe(
      404,
    );

    const r = await F(ALFA, "POST", "/reset-password", { customerId: cust.id });
    expect(r.statusCode).toBe(200);
    const { code } = r.json() as { code: string };
    const kind = (
      await admin.query(
        "select kind from activation_codes where customer_id = $1 and used_at is null",
        [cust.id],
      )
    ).rows;
    expect(kind).toEqual([{ kind: "reset" }]);

    // um código de reset não serve para ativar nem o inverso
    expect((await activate(code)).statusCode).toBe(400);
    expect(
      (await call(null, "POST", "/api/auth/reset", { code: "ZZZZZZZZ", password: "outra-senha-9" }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call(null, "POST", "/api/auth/reset", { code, password: "curta" })).statusCode,
    ).toBe(400);

    const ok = await call(null, "POST", "/api/auth/reset", { code, password: "outra-senha-9" });
    expect(ok.statusCode).toBe(200);
    expect(
      (await call(null, "POST", "/api/auth/reset", { code, password: "outra-senha-9" })).statusCode,
    ).toBe(400); // uso único
    expect(
      (await call(null, "GET", "/api/auth/me", undefined, { ml_sid: cust.sid })).statusCode,
    ).toBe(401); // sessão antiga morreu
    expect(
      (
        await call(null, "POST", "/api/auth/login", {
          identifier: cust.identifier,
          password: "senha-forte-1",
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await call(null, "POST", "/api/auth/login", {
          identifier: cust.identifier,
          password: "outra-senha-9",
        })
      ).statusCode,
    ).toBe(200);
  });

  // ---------- Integração S1 (requirePharmacy) + S2 ----------
  it("integração S1+S2: rotas S2 protegidas pelo guard requirePharmacy", async () => {
    const prodApp = Fastify();
    await prodApp.register(cookie);
    await prodApp.register(pharmacyRoutes, { prefix: "/api/farmacia" });
    await prodApp.register(farmaciaRoutes, { prefix: "/api/farmacia", guard: requirePharmacy });
    await prodApp.ready();
    try {
      const noSession = await prodApp.inject({
        method: "GET",
        url: "/api/farmacia/customers",
      });
      expect(noSession.statusCode).toBe(401);

      const userRows = (
        await admin.query(
          "select id, pharmacy_id from pharmacy_users where pharmacy_id = $1 limit 1",
          [ALFA],
        )
      ).rows;
      if (userRows[0]) {
        const token = "s1-s2-test-token";
        const hash = createHash("sha256").update(token, "utf8").digest().toString("hex");
        await admin.query(
          "insert into sessions (id, user_id, expires_at) values ($1, $2, now() + interval '1 hour') on conflict (id) do nothing",
          [hash, userRows[0].id],
        );
        try {
          const withSession = await prodApp.inject({
            method: "GET",
            url: "/api/farmacia/customers",
            cookies: { ml_ph: token },
          });
          expect(withSession.statusCode).toBe(200);
        } finally {
          await admin.query("delete from sessions where id = $1", [hash]);
        }
      }
    } finally {
      await prodApp.close();
    }
  });
});
