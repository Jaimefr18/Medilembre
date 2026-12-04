<script lang="ts">
  let { value }: { value: string } = $props();
  let src = $state("");
  $effect(() => {
    const v = value;
    let alive = true;
    import("qrcode").then(({ default: QR }) =>
      QR.toDataURL(v, { margin: 1, width: 240, errorCorrectionLevel: "M" }).then((u) => {
        if (alive) src = u;
      }),
    );
    return () => {
      alive = false;
    };
  });
</script>

{#if src}<img {src} alt="QR de ativação" width="240" height="240" style="border-radius:12px;background:#fff" />{/if}
