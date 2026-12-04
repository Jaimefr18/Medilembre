<script lang="ts">
  import { onMount } from "svelte";
  import { api } from "$lib/api";
  import { fmtDate, refreshPending } from "$lib/farmacia.svelte";
  import { showToast } from "$lib/toast.svelte";

  type R = {
    id: string; status: string; createdAt: string; customerName: string; customerPhone: string | null;
    productName: string; productPack: string;
  };
  let items = $state<R[]>([]);
  let filter = $state<"pendente" | "todas">("pendente");
  let loading = $state(true);
  const label: Record<string, string> = { pendente: "Pendente", confirmada: "Confirmada", recusada: "Recusada", cancelada: "Cancelada" };

  async function load() {
    try {
      const r = await api<{ items: R[] }>(`/farmacia/reservations${filter === "pendente" ? "?status=pendente" : ""}`);
      items = r.items;
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      loading = false;
    }
    await refreshPending();
  }
  async function decide(id: string, status: "confirmada" | "recusada" | "cancelada") {
    try {
      await api(`/farmacia/reservations/${id}`, { method: "PATCH", body: { status } });
      await load();
    } catch (e) {
      showToast((e as Error).message);
      await load(); // estado pode ter mudado noutro ecrã
    }
  }
  onMount(load);
</script>

<div class="tabs" role="tablist" style="max-width:340px">
  <button role="tab" aria-selected={filter === "pendente"} class:a={filter === "pendente"} onclick={() => { filter = "pendente"; load(); }}>Pendentes</button>
  <button role="tab" aria-selected={filter === "todas"} class:a={filter === "todas"} onclick={() => { filter = "todas"; load(); }}>Todas</button>
</div>

<div class="list">
  {#each items as r (r.id)}
    <div class="rowc">
      <div class="grow">
        <b>{r.productName}</b>
        <span class="mut" style="font-size:14px">{r.productPack} · {r.customerName}{r.customerPhone ? ` (${r.customerPhone})` : ""} · {fmtDate(r.createdAt)}</span>
      </div>
      <span class="tag" class:n={r.status !== "pendente"}>{label[r.status]}</span>
      {#if r.status === "pendente"}
        <button class="sm" onclick={() => decide(r.id, "confirmada")}>Confirmar</button>
        <button class="sm" onclick={() => decide(r.id, "recusada")}>Recusar</button>
      {:else if r.status === "confirmada"}
        <button class="sm" onclick={() => decide(r.id, "cancelada")}>Cancelar</button>
      {/if}
    </div>
  {:else}
    <p class="mut c" style="padding:24px">{loading ? "A carregar…" : "Sem reservas."}</p>
  {/each}
</div>
