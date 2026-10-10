<script setup lang="ts">
// Histogram pokrycia folii: pole folii na osi log₂(pole widocznego celu pod trójkątem / pole trójkąta).
// Słupek ma kolor, jaki trójkąt o tym pokryciu dostaje w trybie `cover`. Wysokość logarytmiczna jak
// w histogramie widoczności: ogony (wypustki, błony) to mały ułamek pola.
import { computed, onMounted, ref, watch } from "vue";
import { COVER_HIST_LOG2 } from "@shrinkwrap/engine";
import { COVER_HIGH, COVER_LOW, coverColor, css } from "./palette";

const props = defineProps<{ bins: number[] }>();

const WIDTH = 300;
const HEIGHT = 48;
const canvas = ref<HTMLCanvasElement>();

/** Środek koszyka k jako pokrycie. */
const center = (k: number) => 2 ** (((k + 0.5) / props.bins.length) * 2 * COVER_HIST_LOG2 - COVER_HIST_LOG2);
/** Pierwszy koszyk o log₂ ≥ x. */
const binAt = (x: number) => Math.round(((x + COVER_HIST_LOG2) / (2 * COVER_HIST_LOG2)) * props.bins.length);
const total = computed(() => props.bins.reduce((a, b) => a + b, 0));
const share = (from: number, to: number) => (total.value > 0 ? (100 * props.bins.slice(from, to).reduce((a, b) => a + b, 0)) / total.value : 0);
const low = computed(() => share(0, binAt(-1)));
const high = computed(() => share(binAt(1), props.bins.length));
const median = computed(() => {
  let sum = 0;
  const k = props.bins.findIndex((a) => (sum += a) >= total.value / 2);
  return k < 0 ? 0 : center(k);
});

function draw() {
  const el = canvas.value;
  const g = el?.getContext("2d");
  if (!el || !g) return;
  const dpr = window.devicePixelRatio || 1;
  el.width = WIDTH * dpr;
  el.height = HEIGHT * dpr;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = "#1b2027";
  g.fillRect(0, 0, WIDTH, HEIGHT);
  const n = props.bins.length;
  const peak = Math.max(...props.bins, 1e-12);
  const K = 1000;
  const w = WIDTH / n;
  props.bins.forEach((area, k) => {
    if (area <= 0) return;
    const h = (HEIGHT - 4) * (Math.log1p((K * area) / peak) / Math.log1p(K));
    g.fillStyle = css(coverColor(center(k)));
    g.fillRect(k * w + 0.5, HEIGHT - h, w - 1, h);
  });
  // Pokrycie 1: folia leży nad celem jak on sam.
  g.fillStyle = "#ffffff55";
  g.fillRect(WIDTH / 2 - 0.5, 0, 1, HEIGHT);
}

onMounted(draw);
watch(() => props.bins, draw, { deep: true });
</script>

<template>
  <div class="histogram">
    <canvas ref="canvas" :style="{ width: `${WIDTH}px`, height: `${HEIGHT}px` }" />
    <div class="axis"><span>≤ 1/{{ 2 ** COVER_HIST_LOG2 }}</span><span>1</span><span>≥ {{ 2 ** COVER_HIST_LOG2 }}</span></div>
    <div class="muted" title="visible target area whose nearest foil triangle is this one, divided by the triangle's area; foil area shares">
      cover median {{ median.toFixed(2) }} ·
      <span :style="{ color: css(COVER_LOW) }" title="little or no visible target under the triangle: spans air or hidden target">{{ low.toFixed(1) }}% below ½</span> ·
      <span :style="{ color: css(COVER_HIGH) }" title="more target under the triangle than the triangle itself: protrusions, wrinkles, foil too coarse">{{ high.toFixed(1) }}% above 2</span>
    </div>
  </div>
</template>

<style scoped>
.histogram {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
canvas {
  border: 1px solid #2f3640;
  border-radius: 4px;
}
.axis {
  display: flex;
  justify-content: space-between;
  width: 300px;
  font-size: 11px;
  color: #8a929c;
}
.muted {
  color: #8a929c;
}
</style>
