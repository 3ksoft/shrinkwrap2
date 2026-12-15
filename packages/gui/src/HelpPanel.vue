<script setup lang="ts">
// Skróty z tabeli akcji i gesty myszy: osobne okienko pod panelem informacji, otwierane przyciskiem `?` w jego rogu.
import type { Action } from "./ui";

defineProps<{ actions: Action[]; hints: string[] }>();
</script>

<template>
  <table class="help">
    <tr v-for="a in actions" :key="a.id">
      <td class="key">{{ a.key }}</td>
      <td>{{ a.label }}</td>
    </tr>
    <tr v-for="h in hints" :key="h">
      <td class="key">{{ h.split(": ")[0] }}</td>
      <td>{{ h.split(": ")[1] }}</td>
    </tr>
  </table>
</template>

<style scoped>
.help {
  align-self: flex-end;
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
</style>
