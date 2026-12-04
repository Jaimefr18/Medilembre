import { api } from "./api";

/** Rotas do login da farmácia (S1). */
export const S1 = {
  login: "/farmacia/auth/login",
  me: "/farmacia/auth/me",
  logout: "/farmacia/auth/logout",
};

export const pharm = $state({
  status: "loading" as "loading" | "in" | "out",
  name: "",
  pending: 0,
});

export async function loadPharmacy() {
  try {
    const me = await api<{ pharmacy?: string; pharmacyName?: string; name?: string }>(S1.me);
    pharm.name = me.pharmacy ?? me.pharmacyName ?? me.name ?? "";
    pharm.status = "in";
    await refreshPending();
  } catch {
    pharm.status = "out";
  }
}

export async function refreshPending() {
  try {
    pharm.pending = (
      await api<{ pending: number }>("/farmacia/reservations?status=pendente")
    ).pending;
  } catch {}
}

export async function logoutPharmacy() {
  await api(S1.logout, { method: "POST" }).catch(() => {});
  pharm.status = "out";
  pharm.name = "";
}

export const fmtDate = (iso: string) =>
  new Intl.DateTimeFormat("pt-PT", { dateStyle: "short", timeStyle: "short" }).format(
    new Date(iso),
  );
