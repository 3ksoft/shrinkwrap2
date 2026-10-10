<script setup lang="ts">
// Gizmo osi świata: rzut ±X ±Y ±Z na ekran z bazy kamery. Klik w oś ustawia widok
// wzdłuż niej (kamera po stronie klikniętego końca).
import { computed } from "vue";
import type { Vec3 } from "./camera";

const props = defineProps<{ basis: { right: Vec3; up: Vec3; forward: Vec3 } }>();
const emit = defineEmits<{ snap: [axis: 0 | 1 | 2, sign: 1 | -1] }>();

const SIZE = 96;
const RADIUS = 34;
const COLORS = ["#e5484d", "#46a758", "#3e63dd"];
const LABELS = ["X", "Y", "Z"];

const ends = computed(() => {
  const { right, up, forward } = props.basis;
  const list = [];
  for (const axis of [0, 1, 2] as const) {
    for (const sign of [1, -1] as const) {
      // Składowa osi w bazie kamery: kolumna `axis` macierzy obrotu.
      const x = sign * right[axis];
      const y = sign * up[axis];
      const depth = sign * forward[axis];
      list.push({ axis, sign, x: SIZE / 2 + RADIUS * x, y: SIZE / 2 - RADIUS * y, depth });
    }
  }
  // Najpierw końce odwrócone od kamery, żeby bliższe przykrywały dalsze.
  return list.sort((a, b) => b.depth - a.depth);
});
</script>

<template>
  <svg class="gizmo" :width="SIZE" :height="SIZE" :viewBox="`0 0 ${SIZE} ${SIZE}`">
    <circle :cx="SIZE / 2" :cy="SIZE / 2" :r="SIZE / 2 - 1" class="disc" />
    <template v-for="end in ends" :key="`${end.axis}${end.sign}`">
      <line
        v-if="end.sign > 0"
        :x1="SIZE / 2"
        :y1="SIZE / 2"
        :x2="end.x"
        :y2="end.y"
        :stroke="COLORS[end.axis]"
        stroke-width="2"
      />
      <g class="end" @click="emit('snap', end.axis, end.sign)">
        <circle
          :cx="end.x"
          :cy="end.y"
          :r="end.sign > 0 ? 8 : 6"
          :fill="end.sign > 0 ? COLORS[end.axis] : 'transparent'"
          :stroke="COLORS[end.axis]"
          stroke-width="1.5"
          :opacity="end.sign > 0 ? 1 : 0.7"
        />
        <text v-if="end.sign > 0" :x="end.x" :y="end.y + 3.5" text-anchor="middle">{{ LABELS[end.axis] }}</text>
        <title>{{ end.sign > 0 ? "+" : "−" }}{{ LABELS[end.axis] }}</title>
      </g>
    </template>
  </svg>
</template>

<style scoped>
.gizmo {
  position: fixed;
  right: 12px;
  bottom: 12px;
  user-select: none;
}
.disc {
  fill: rgba(15, 18, 22, 0.6);
  stroke: #2a3038;
}
.end {
  cursor: pointer;
}
text {
  font: bold 10px ui-monospace, monospace;
  fill: #0f1216;
  pointer-events: none;
}
</style>
