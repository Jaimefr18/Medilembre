# S2 · Painel da Farmácia e Fluxos de Conta

Documentação das funcionalidades integradas no Sprint S2 (Fase 1b) sobre a base S1.

## 1. Base de Dados (`db/migrations/0008_s2_farmacia.sql`)

Requer `0007_pharmacy_panel.sql` (`activation_codes.kind` em `('activate', 'reset')`).

- `consents.version` (`text not null default 'v0'`) + índice `(customer_id, type, granted_at desc)`.
- `client_reservations.decided_at` (`timestamptz`) e `client_reservations.decided_by` (`uuid`).
- Índice único `customers_pharmacy_phone_uidx` em `customers (pharmacy_id, phone) where phone is not null` para impedir telemóveis duplicados na mesma farmácia.
- Índices de consulta: `client_reservations_pharmacy_status_idx` e `activation_codes_customer_idx`.

## 2. Schemas Partilhados (`packages/shared/src/`)

- [`consent.ts`](../packages/shared/src/consent.ts): `CONSENT_VERSION` (`"2026-12-v1"`), `CONSENT_TYPE` (`"lembretes_saude"`), `CONSENT_TEXT` (rascunho provisório para revisão jurídica Lei 22/11 na S5).
- [`index.ts`](../packages/shared/src/index.ts):
  - `CustomerInput` (normalização de telemóvel angolano 9 dígitos -> `+244...`, `phone` e `email` opcionais).
  - `ProductInput`, `ProductPatch`.
  - `ReservationDecision`, `ReservationStatus`, `canReserveTransition`, `reserveSources`.
  - `CustomerIdInput`, `ResetPasswordInput`.

## 3. API (`apps/api/src/`)

Registada em [`index.ts`](../apps/api/src/index.ts) com prefixo `/api/farmacia`:
- `pharmacyRoutes` (S1): `/auth/login` (rate limit por email + IP CGNAT), `/auth/logout`, `/auth/me` (devolve `{ user, pharmacy }`).
- `farmaciaRoutes` (S2, protegida por `requirePharmacy` + `csrfGuard`):
  - `GET /api/farmacia/customers?q=` — lista e pesquisa clientes por nome ou telemóvel.
  - `POST /api/farmacia/customers` — cria cliente na farmácia da sessão (`201`, ou `409` se telemóvel duplicado na mesma farmácia).
  - `POST /api/farmacia/codes` — emite código de ativação de 8 caracteres sem ambíguos (`codes.ts`), válido por 7 dias, uso único (`Cache-Control: no-store`).
  - `POST /api/farmacia/reset-password` — emite código de redefinição (`kind = 'reset'`), válido por 24 horas (`409` se cliente ainda não tiver conta).
  - `GET /api/farmacia/reservations?status=` — lista reservas e devolve `{ items, pending }`.
  - `PATCH /api/farmacia/reservations/:id` — decide reserva (`pendente -> confirmada|recusada`, `confirmada -> cancelada`); `404` se inexistente, `409` se transição inválida.
  - `GET /api/farmacia/products`, `POST /api/farmacia/products`, `PATCH /api/farmacia/products/:id`, `DELETE /api/farmacia/products/:id` (desativa `active = false`).
  - `GET /api/farmacia/adherence?days=7|14|30` — calcula doses previstas/tomadas e taxa (%) por cliente e totais da farmácia.

Rotas do cliente atualizadas em [`client.ts`](../apps/api/src/client.ts):
- `POST /api/auth/activate` — exige `consent: true` e `consentVersion === CONSENT_VERSION`, valida código `kind = 'activate'`, grava consentimento com RLS de tenant, e trata corrida (`23505`) com `409`.
- `POST /api/auth/reset` — valida código `kind = 'reset'`, atualiza senha, marca código usado e termina todas as sessões antigas (`client_sessions`).

## 4. Interface Web (`apps/web/src/`)

- `lib/farmacia.svelte.ts`: estado da farmácia autenticada (`S1.login/me/logout`), leitura compatível com `{ pharmacy }` do S1 e contador `pharm.pending`.
- `lib/QrCode.svelte`: geração de QR code no browser via `qrcode`.
- `routes/farmacia/entrar/+page.svelte`: login do painel da farmácia.
- `routes/farmacia/(painel)/+layout.svelte`: navegação com abas Clientes, Reservas (com badge de pendentes), Produtos e Adesão.
- `routes/farmacia/(painel)/+page.svelte`: gestão de clientes, criação, pesquisa e modal de código/QR de ativação ou reset.
- `routes/farmacia/(painel)/reservas/+page.svelte`: filtro Pendentes/Todas e ações Confirmar/Recusar/Cancelar.
- `routes/farmacia/(painel)/produtos/+page.svelte`: criação, edição e desativação/reativação de produtos.
- `routes/farmacia/(painel)/adesao/+page.svelte`: painel de adesão para 7, 14 ou 30 dias.
- `routes/ativar/+page.svelte`: checkbox obrigatório de consentimento explícito (`CONSENT_TEXT`).
- `routes/redefinir/+page.svelte`: redefinição de senha com código da farmácia (`/entrar` aponta para `/redefinir`; `/recuperar` redireciona para `/redefinir`).

## 5. Verificação

- Migração `0008_s2_farmacia.sql` aplicada via `pnpm db:migrate`.
- `pnpm lint` (`biome check .`): limpo.
- `pnpm typecheck`: limpo em todos os workspaces.
- `pnpm --filter @medilembre/web check` (`svelte-check`) e `vite build`: sem erros nem avisos.
- `pnpm test` (`vitest run`): 7 ficheiros, 44 testes passaram (`codes.test.ts`, `farmacia.test.ts`, `farmacia-login.test.ts`, `pharmacy-create.test.ts`, `rls.test.ts`, `worker/reminders.test.ts`, `core/reminders.test.ts`).
