<script lang="ts">
  import { onMount } from "svelte";
  import { api } from "$lib/api";
  import { showToast } from "$lib/toast.svelte";

  type P = { id: string; name: string; pack: string; active: boolean };
  let items = $state<P[]>([]);
  let loading = $state(true);
  let editing = $state<string | null>(null);
  let form = $state({ name: "", pack: "" });
  let busy = $state(false);
  let dlg: HTMLDialogElement;

  async function load() {
    try {
      items = await api<P[]>("/farmacia/products");
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      loading = false;
    }
  }
  function openNew() {
    editing = null;
    form = { name: "", pack: "" };
    dlg.showModal();
  }
  function openEdit(p: P) {
    editing = p.id;
    form = { name: p.name, pack: p.pack };
    dlg.showModal();
  }
  async function save() {
    busy = true;
    try {
      if (editing) await api(`/farmacia/products/${editing}`, { method: "PATCH", body: form });
      else await api("/farmacia/products", { method: "POST", body: form });
      dlg.close();
      await load();
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      busy = false;
    }
  }
  async function toggle(p: P) {
    try {
      if (p.active) await api(`/farmacia/products/${p.id}`, { method: "DELETE" });
      else await api(`/farmacia/products/${p.id}`, { method: "PATCH", body: { active: true } });
      await load();
    } catch (e) {
      showToast((e as Error).message);
    }
  }
  onMount(load);
</script>

<div class="row" style="margin-bottom:10px">
  <p class="mut" style="font-size:15px">Os clientes só veem e reservam produtos ativos.</p>
  <button class="sm" onclick={openNew}>+ Novo produto</button>
</div>

<div class="list">
  {#each items as p (p.id)}
    <div class="rowc">
      <div class="grow" style:opacity={p.active ? 1 : 0.55}><b>{p.name}</b><span class="mut" style="font-size:14px">{p.pack || "—"}</span></div>
      <span class="tag" class:n={!p.active}>{p.active ? "Ativo" : "Desativado"}</span>
      <button class="sm" onclick={() => openEdit(p)}>Editar</button>
      <button class="sm" onclick={() => toggle(p)}>{p.active ? "Desativar" : "Reativar"}</button>
    </div>
  {:else}
    <p class="mut c" style="padding:24px">{loading ? "A carregar…" : "Sem produtos. Adicione o primeiro."}</p>
  {/each}
</div>

<dialog bind:this={dlg}>
  <h2>{editing ? "Editar produto" : "Novo produto"}</h2>
  <label for="pn">Nome</label>
  <div class="in"><input id="pn" bind:value={form.name} maxlength="80" placeholder="Ex.: Losartana 50 mg" /></div>
  <label for="pk">Embalagem</label>
  <div class="in"><input id="pk" bind:value={form.pack} maxlength="80" placeholder="Ex.: Caixa com 30 comprimidos" /></div>
  <div style="display:flex;gap:10px;margin-top:20px">
    <button class="sm" style="flex:1" onclick={() => dlg.close()}>Cancelar</button>
    <button class="btn" style="flex:1;height:44px" disabled={busy || !form.name.trim()} onclick={save}>Guardar</button>
  </div>
</dialog>
