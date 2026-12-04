<script lang="ts">
  import QrCode from "$lib/QrCode.svelte";
  import { api } from "$lib/api";
  import { fmtDate } from "$lib/farmacia.svelte";
  import { showToast } from "$lib/toast.svelte";

  type C = { id: string; name: string; phone: string | null; email: string | null; hasLogin: boolean };
  type Issued = { name: string; kind: "activation" | "reset"; code: string; expiresAt: string };

  let list = $state<C[]>([]);
  let q = $state("");
  let loading = $state(true);
  let form = $state({ name: "", phone: "", email: "" });
  let busy = $state(false);
  let issued = $state<Issued | null>(null);
  let addDlg: HTMLDialogElement;
  let codeDlg: HTMLDialogElement;

  const url = (code: string) => `${location.origin}/ativar?c=${code}`;

  async function load() {
    try {
      list = await api<C[]>(`/farmacia/customers?q=${encodeURIComponent(q.trim())}`);
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    q;
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  });

  async function create() {
    busy = true;
    try {
      await api("/farmacia/customers", {
        method: "POST",
        body: { name: form.name, ...(form.phone.trim() && { phone: form.phone }), ...(form.email.trim() && { email: form.email }) },
      });
      addDlg.close();
      form = { name: "", phone: "", email: "" };
      await load();
    } catch (e) {
      showToast((e as Error).message);
    } finally {
      busy = false;
    }
  }

  async function issue(c: C) {
    const kind = c.hasLogin ? "reset" : "activation";
    try {
      const r = await api<{ code: string; expiresAt: string }>(
        kind === "reset" ? "/farmacia/reset-password" : "/farmacia/codes",
        { method: "POST", body: { customerId: c.id } },
      );
      issued = { name: c.name, kind, ...r };
      codeDlg.showModal();
    } catch (e) {
      showToast((e as Error).message);
    }
  }
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => showToast("Copiado"));
</script>

<div class="row" style="margin-bottom:10px">
  <div class="in" style="flex:1;max-width:360px"><input bind:value={q} placeholder="Pesquisar nome ou telemóvel" aria-label="Pesquisar" /></div>
  <button class="sm" onclick={() => addDlg.showModal()}>+ Novo cliente</button>
</div>

<div class="list">
  {#each list as c (c.id)}
    <div class="rowc">
      <div class="grow">
        <b>{c.name}</b>
        <span class="mut" style="font-size:14px">{c.phone ?? "sem telemóvel"}{c.email ? ` · ${c.email}` : ""}</span>
      </div>
      <span class="tag" class:n={!c.hasLogin}>{c.hasLogin ? "Conta ativa" : "Por ativar"}</span>
      <button class="sm" onclick={() => issue(c)}>{c.hasLogin ? "Redefinir senha" : "Código / QR"}</button>
    </div>
  {:else}
    <p class="mut c" style="padding:24px">{loading ? "A carregar…" : "Sem clientes. Adicione o primeiro."}</p>
  {/each}
</div>

<dialog bind:this={addDlg}>
  <h2>Novo cliente</h2>
  <label for="cn">Nome</label>
  <div class="in"><input id="cn" bind:value={form.name} maxlength="120" /></div>
  <label for="cp">Telemóvel (opcional)</label>
  <div class="in"><input id="cp" bind:value={form.phone} inputmode="tel" placeholder="9XX XXX XXX" /></div>
  <label for="ce">Email (opcional)</label>
  <div class="in"><input id="ce" type="email" bind:value={form.email} /></div>
  <div style="display:flex;gap:10px;margin-top:20px">
    <button class="sm" style="flex:1" onclick={() => addDlg.close()}>Cancelar</button>
    <button class="btn" style="flex:1;height:44px" disabled={busy || form.name.trim().length < 2} onclick={create}>Guardar</button>
  </div>
</dialog>

<dialog bind:this={codeDlg} onclose={() => (issued = null)}>
  {#if issued}
    <h2>{issued.kind === "reset" ? "Redefinir senha" : "Ativar conta"}</h2>
    <p class="mut" style="font-size:15px">{issued.name} · válido até {fmtDate(issued.expiresAt)}</p>
    <div class="codebig">{issued.code}</div>
    {#if issued.kind === "activation"}
      <div class="c"><QrCode value={url(issued.code)} /></div>
    {/if}
    <p class="mut" style="font-size:13px;margin-top:10px">
      Este código só é mostrado agora e é de uso único. Se o perder, gere um novo (o anterior deixa de funcionar).
    </p>
    <div style="display:flex;gap:10px;margin-top:16px">
      <button class="sm" style="flex:1" onclick={() => copy(issued!.code)}>Copiar código</button>
      {#if issued.kind === "activation"}<button class="sm" style="flex:1" onclick={() => copy(url(issued!.code))}>Copiar link</button>{/if}
      <button class="btn" style="flex:1;height:44px" onclick={() => codeDlg.close()}>Fechar</button>
    </div>
  {/if}
</dialog>
