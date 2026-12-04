<script lang="ts">
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import Icon from "$lib/Icon.svelte";
  import { api } from "$lib/api";
  import { showToast } from "$lib/toast.svelte";

  let code = $state("");
  let password = $state("");
  let err = $state("");
  let busy = $state(false);

  onMount(() => {
    const c = new URL(location.href).searchParams.get("c");
    if (c) code = c.toUpperCase();
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    err = "";
    busy = true;
    try {
      await api("/auth/reset", { method: "POST", body: { code, password } });
      showToast("Senha alterada. Entre com a nova senha.");
      await goto("/entrar");
    } catch (x) {
      err = (x as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<div class="shell">
  <div class="scr">
    <div class="c" style="display:flex;justify-content:center;margin-top:24px">
      <div class="logo"><i><Icon name="pill" /></i>Medilembre</div>
    </div>
    <h1 class="c" style="margin-top:22px">Redefinir senha</h1>
    <p class="c mut" style="font-size:16px;margin-top:8px">Peça um código de redefinição à sua farmácia.</p>
    <form onsubmit={submit}>
      <label for="c">Código</label>
      <div class="in"><Icon name="shield" /><input id="c" bind:value={code} autocapitalize="characters" maxlength="16" required /></div>
      <label for="p">Nova senha (mínimo 8 caracteres)</label>
      <div class="in"><Icon name="lock" /><input id="p" type="password" bind:value={password} autocomplete="new-password" minlength="8" maxlength="128" required /></div>
      {#if err}<p class="err" role="alert">{err}</p>{/if}
      <button class="btn" style="margin-top:20px" disabled={busy}>Guardar senha <Icon name="arrow" /></button>
    </form>
    <div class="c" style="margin-top:18px"><a class="link" href="/entrar">Voltar a Entrar</a></div>
  </div>
</div>
