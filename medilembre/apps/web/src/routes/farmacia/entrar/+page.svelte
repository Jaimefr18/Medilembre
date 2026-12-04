<script lang="ts">
  import { goto } from "$app/navigation";
  import Icon from "$lib/Icon.svelte";
  import { api } from "$lib/api";
  import { S1 } from "$lib/farmacia.svelte";

  let email = $state("");
  let password = $state("");
  let err = $state("");
  let busy = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    err = "";
    busy = true;
    try {
      await api(S1.login, { method: "POST", body: { email, password } });
      await goto("/farmacia");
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
      <div class="logo"><i><Icon name="pill" /></i>Medilembre · Farmácia</div>
    </div>
    <h1 class="c" style="margin-top:22px">Entrar no painel</h1>
    <form onsubmit={submit}>
      <label for="e">Email</label>
      <div class="in"><Icon name="user" /><input id="e" type="email" bind:value={email} autocomplete="username" required /></div>
      <label for="p">Senha</label>
      <div class="in"><Icon name="lock" /><input id="p" type="password" bind:value={password} autocomplete="current-password" required /></div>
      {#if err}<p class="err" role="alert">{err}</p>{/if}
      <button class="btn" style="margin-top:20px" disabled={busy}>Entrar <Icon name="arrow" /></button>
    </form>
  </div>
</div>
