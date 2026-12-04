<script lang="ts">
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";

  onMount(() => {
    void goto(`/redefinir${location.search}`, { replaceState: true });
  });
</script>
