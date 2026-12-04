<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { loadPharmacy, logoutPharmacy, pharm } from "$lib/farmacia.svelte";

  let { children } = $props();
  const tabs = [
    ["/farmacia", "Clientes"],
    ["/farmacia/reservas", "Reservas"],
    ["/farmacia/produtos", "Produtos"],
    ["/farmacia/adesao", "Adesão"],
  ] as const;

  onMount(async () => {
    await loadPharmacy();
    if (pharm.status === "out") await goto("/farmacia/entrar", { replaceState: true });
  });
  async function sair() {
    await logoutPharmacy();
    await goto("/farmacia/entrar", { replaceState: true });
  }
</script>

<div class="shell wide">
  {#if pharm.status === "in"}
    <div class="scr">
      <div class="top" style="margin-bottom:0">
        <h1 style="font-size:26px">{pharm.name || "Painel da farmácia"}</h1>
        <button class="sm" onclick={sair}>Sair</button>
      </div>
      <nav class="pnav" aria-label="Painel" style="position:static;border:0;padding:0;background:none">
        {#each tabs as [href, label]}
          {@const active = href === "/farmacia" ? page.url.pathname === "/farmacia" : page.url.pathname.startsWith(href)}
          <a {href} class:a={active} aria-current={active ? "page" : undefined}>
            {label}{#if href.endsWith("reservas") && pharm.pending > 0}<span class="badge" aria-label="{pharm.pending} pendentes">{pharm.pending}</span>{/if}
          </a>
        {/each}
      </nav>
      {@render children()}
    </div>
  {:else}
    <div class="scr"><p class="mut c" style="margin-top:40px">A carregar…</p></div>
  {/if}
</div>
