<script setup lang="ts">
// Suwak progu na histogramie widoczności celu. Oś wykresu jest skalą kolorów modelu: słupek ma
// kolor, jaki na modelu dostaje trójkąt o tej widoczności, więc próg widać w obu miejscach tak samo.
// Wysokość w skali logarytmicznej, bo większość pola to powierzchnia wypukła przy v ≈ 0.5, a próg
// stawia się w dolinie rozkładu przy małych v.
import { computed, onMounted, ref, watch } from "vue";
import { css, visibilityColor } from "./palette";

const props = defineProps<{ bins: number[]; max: number; modelValue: number }>();
const emit = defineEmits<{ "update:modelValue": [value: number] }>();

const WIDTH = 300;
const HEIGHT = 64;
const canvas = ref<HTMLCanvasElement>();

const total = computed(() => props.bins.reduce((a, b) => a + b, 0));
const below = computed(() => {
  const n = props.bins.length;
  const cut = (props.modelValue / props.max) * n;
  // Koszyk przecięty progiem liczy się proporcjonalnie.
  return props.bins.reduce((sum, area, k) => sum + area * Math.min(Math.max(cut - k, 0), 1), 0);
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
    const [r, gr, b] = visibilityColor(((k + 0.5) / n) * props.max, props.modelValue, props.max);
    // Ściemnienie ku podstawie, żeby słupek miał czytelną wysokość mimo koloru zależnego od x.
    const grad = g.createLinearGradient(0, HEIGHT, 0, HEIGHT - h);
    grad.addColorStop(0, css([0.55 * r, 0.55 * gr, 0.55 * b]));
    grad.addColorStop(1, css([r, gr, b]));
    g.fillStyle = grad;
    g.fillRect(k * w + 0.5, HEIGHT - h, w - 1, h);
  });
  const x = (props.modelValue / props.max) * WIDTH;
  g.fillStyle = "#ffffff";
  g.fillRect(Math.round(x) - 1, 0, 2, HEIGHT);
}

function pick(event: PointerEvent) {
  const rect = canvas.value!.getBoundingClientRect();
  const t = Math.min(Math.max((event.clientX - rect.left) / rect.width, 0), 1);
  emit("update:modelValue", Math.round(t * props.max * 1000) / 1000);
}

function down(event: PointerEvent) {
  canvas.value!.setPointerCapture(event.pointerId);
  pick(event);
}

function move(event: PointerEvent) {
  if (event.buttons & 1) pick(event);
}

onMounted(draw);
watch(() => [props.bins, props.modelValue, props.max], draw, { deep: true });
</script>

<template>
  <div class="histogram">
    <canvas ref="canvas" :style="{ width: `${WIDTH}px`, height: `${HEIGHT}px` }" @pointerdown="down" @pointermove="move" />
    <div class="axis"><span>0</span><span>{{ (max / 2).toFixed(2) }}</span><span>{{ max.toFixed(2) }}</span></div>
    <div class="muted">
      hidden below v {{ modelValue.toFixed(3) }}: {{ total > 0 ? ((100 * below) / total).toFixed(1) : "–" }}% of target area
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
  cursor: ew-resize;
  border: 1px solid #2f3640;
  border-radius: 4px;
  touch-action: none;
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
