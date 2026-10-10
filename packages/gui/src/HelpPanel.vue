<script setup lang="ts">
// Skróty z tabeli akcji i gesty myszy; zwinięty do przycisku, żeby nie zasłaniał widoku.
import type { Action } from "./ui";

defineProps<{ actions: Action[]; hints: string[] }>();
const open = defineModel<boolean>("open", { required: true });
</script>

<template>
  <div class="help">
    <button :class="{ active: open }" title="?" @click="open = !open">?</button>
    <table v-if="open">
      <tr v-for="a in actions" :key="a.id">
        <td class="key">{{ a.key }}</td>
        <td>{{ a.label }}</td>
      </tr>
      <tr v-for="h in hints" :key="h">
        <td class="key">{{ h.split(": ")[0] }}</td>
        <td>{{ h.split(": ")[1] }}</td>
      </tr>
    </table>
  </div>
</template>

<style scoped>
.help {
  position: fixed;
  left: 12px;
  bottom: 12px;
  display: flex;
  flex-direction: column-reverse;
  align-items: flex-start;
  gap: 6px;
}
table {
  padding: 8px 10px;
  background: rgba(15, 18, 22, 0.85);
  border: 1px solid #2a3038;
  border-radius: 6px;
  border-spacing: 10px 2px;
  color: #8a929c;
}
.key {
  color: #c9d1d9;
  text-align: right;
  white-space: nowrap;
}
button {
  font: inherit;
  color: inherit;
  background: #1b2027;
  border: 1px solid #2f3640;
  border-radius: 4px;
  padding: 3px 9px;
  cursor: pointer;
}
button.active {
  border-color: #ff8c1a;
  color: #ffb066;
}
</style>
