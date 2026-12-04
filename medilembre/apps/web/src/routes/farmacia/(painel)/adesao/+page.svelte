<script lang="ts">
  import { api } from "$lib/api";
  import { showToast } from "$lib/toast.svelte";

  type Row = { customerId: string; name: string; expected: number; taken: number; rate: number | null };
  let days = $state(7);
  let rows = $state<Row[]>([]);
  let totals = $state<{ expected: number; taken: number; rate: number | null }>({ expected: 0, taken: 0, rate: null });
  let loading = $state(true);

  $effect(() => {
    const d = days;
    loading = true;
    api<{ customers: Row[]; totals: typeof totals }>(`/farmacia/adherence?days=${d}`)
      .then((r) => {
        rows = r.customers.filter((c) => c.expected > 0);
        totals = r.totals;
      })
      .catch((e) => showToast((e as Error).message))
      .finally(() => (loading = false));
  });
</script>

<div class="row" style="margin-bottom:12px">
  <div>
    <h2>{totals.rate === null ? "—" : `${totals.rate}%`} de adesão</h2>
    <span class="mut" style="font-size:14px">{totals.taken} de {totals.expected} doses tomadas · últimos {days} dias</span>
  </div>
  <div class="tabs" style="margin:0">
    {#each [7, 14, 30] as d}<button class:a={days === d} onclick={() => (days = d)} style="padding:0 14px">{d} d</button>{/each}
  </div>
</div>

<div class="list">
  {#each rows as r (r.customerId)}
    <div class="rowc">
      <div class="grow"><b>{r.name}</b><span class="mut" style="font-size:14px">{r.taken} de {r.expected} doses</span></div>
      <div class="meter" class:low={(r.rate ?? 0) < 50} role="img" aria-label="{r.rate}%"><i style="width:{r.rate ?? 0}%"></i></div>
      <b style="width:52px;text-align:right">{r.rate}%</b>
    </div>
  {:else}
    <p class="mut c" style="padding:24px">{loading ? "A carregar…" : "Sem lembretes ativos neste período."}</p>
  {/each}
</div>
<p class="mut" style="font-size:13px;margin-top:10px">
  Conta só lembretes que ainda existem; lembretes apagados deixam de contar (histórico completo chega com o soft delete da Fase 2).
</p>
