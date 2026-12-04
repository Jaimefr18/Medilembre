# MediLembre

PWA + API + worker + PostgreSQL (RLS por farmácia). Ver [`docs/`](docs/decisoes.md) e [`docs/s2-painel-farmacia.md`](docs/s2-painel-farmacia.md).

## Arrancar (Ubuntu 24.04)

```bash
corepack enable && corepack prepare pnpm@9.15.0 --activate   # Node 22 (fnm/mise) já instalado
cp .env.example .env
pnpm install
pnpm db:up && pnpm db:migrate && pnpm db:seed
pnpm vapid          # cola as chaves em .env (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY)
pnpm dev            # web :5173, api :3000, worker
pnpm test           # suíte completa (core, API, RLS, painel da farmácia, worker)
```

## Criar farmácia admin

```bash
pnpm pharmacy:create "Farmácia Central" admin@farmacia.ao "senha-com-10+-caracteres" [NIF] [telefone]
```

## Estrutura
- `apps/web` SvelteKit (app do cliente + painel da farmácia `/farmacia` + Capacitor Android) + service worker
- `apps/api` Fastify (`/api/*` cliente e `/api/farmacia/*` painel da farmácia)
- `apps/worker` worker de lembretes + `web-push`
- `packages/core` regras puras (lembretes, fusos, estados) · `packages/shared` schemas zod e consentimento
- `db/migrations` SQL com RLS (`0001` a `0008`) · `scripts/db.mjs` migrações e seed

## Verificação e qualidade

```bash
pnpm lint                               # biome check .
pnpm typecheck                          # tsc --noEmit em todos os pacotes
pnpm --filter @medilembre/web check     # svelte-kit sync && svelte-check
pnpm --filter @medilembre/web build     # build estático Vite/SvelteKit
pnpm test                               # vitest run
```

## Notas importantes
- A API liga como `medilembre_app` (sujeita a RLS); migrações e worker usam o admin. Nunca ligar a API como admin.
- As rotas de gestão da farmácia (`/api/farmacia/*`) exigem sessão via cookie `ml_ph` (`requirePharmacy`) e proteção CSRF (`x-ml: 1`).
- O texto de consentimento em `packages/shared/src/consent.ts` é um rascunho a validar juridicamente na S5 (Lei 22/11).
