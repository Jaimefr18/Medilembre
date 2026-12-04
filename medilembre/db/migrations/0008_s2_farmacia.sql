-- MediLembre · S2 (Fase 1b): consentimento versionado, decisão de reservas, unicidade de telemóvel por farmácia.
-- Requer 0007 (activation_codes.kind) do S1.
alter table consents add column if not exists version text not null default 'v0';
create index if not exists consents_customer_idx on consents (customer_id, type, granted_at desc);

alter table client_reservations
  add column if not exists decided_at timestamptz,
  add column if not exists decided_by uuid;

-- Um telemóvel só pode existir uma vez por farmácia (evita clientes duplicados no painel).
create unique index if not exists customers_pharmacy_phone_uidx
  on customers (pharmacy_id, phone) where phone is not null;

-- Pesquisa/ordenação do painel e filtro por estado de reserva.
create index if not exists client_reservations_pharmacy_status_idx
  on client_reservations (pharmacy_id, status, created_at desc);
create index if not exists activation_codes_customer_idx
  on activation_codes (customer_id, kind) where used_at is null;
