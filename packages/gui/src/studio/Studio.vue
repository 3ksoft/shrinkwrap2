<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from "vue";
import { groups, presets } from "./head";
import { createStudio } from "./render";

const canvas = ref<HTMLCanvasElement>();
const error = ref("");
const preset = ref<keyof typeof presets>("Kanciasta");
const shape = ref([...presets[preset.value]]);
const sections = groups.map(([name, labels], i) => ({
  name, fields: labels.map((label, j) => ({ label, index: j + groups.slice(0, i).reduce((sum, group) => sum + group[1].length, 0) })),
}));
const views = { "Przód": 0, "¾": 0.66, "Profil": Math.PI/2, "Tył": Math.PI };
const yaw = ref(0.66);
const pitch = ref(0);
const zoom = ref(0.77);
const clay = ref(false);
const hair = ref(true);
const reference = ref("");
const alpha = ref(50);
const scale = ref(100);
const offset = ref([0,0]);
let studio: Awaited<ReturnType<typeof createStudio>> | undefined;
let frame = 0;
const draw = () => {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => studio?.draw(shape.value, yaw.value, pitch.value, zoom.value, clay.value, hair.value));
};
const resize = new ResizeObserver(draw);
watch([shape, yaw, pitch, zoom, clay, hair], draw, { deep: true });
onMounted(async () => {
  document.title = "Character Studio";
  try {
    studio = await createStudio(canvas.value!);
    resize.observe(canvas.value!);
    draw();
  } catch (e) { error.value = String(e); }
});
onUnmounted(() => {
  resize.disconnect();
  cancelAnimationFrame(frame);
  studio?.destroy();
  URL.revokeObjectURL(reference.value);
});
function reset() { shape.value = [...presets[preset.value]]; }
function snap(angle: number) {
  yaw.value = angle;
  pitch.value = 0;
}
function drag(e: PointerEvent) {
  if (!canvas.value?.hasPointerCapture(e.pointerId)) return;
  if (e.shiftKey && reference.value) {
    offset.value = [offset.value[0]! + e.movementX, offset.value[1]! + e.movementY];
  } else {
    yaw.value -= e.movementX * 0.008;
    pitch.value = Math.max(-1.4, Math.min(1.4, pitch.value + e.movementY * 0.008));
  }
}
function clearImage() {
  URL.revokeObjectURL(reference.value);
  reference.value = "";
  offset.value = [0,0];
  scale.value = 100;
}
async function load(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  input.value = "";
  if (file.name.toLowerCase().endsWith(".json")) {
    try {
      const state = JSON.parse(await file.text());
      if (!Array.isArray(state.shape) || state.shape.length !== 16 ||
          !state.shape.every((x: number) => Number.isFinite(x) && x >= 0 && x <= 100)) throw Error();
      shape.value = state.shape;
      hair.value = state.hair !== false;
      if (Object.hasOwn(presets, state.preset)) preset.value = state.preset;
      error.value = "";
    } catch { error.value = "Nieprawidłowy plik postaci."; }
  } else {
    clearImage();
    reference.value = URL.createObjectURL(file);
    snap(0);
  }
}
function save() {
  const a = document.createElement("a");
  a.download = "character.json";
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ preset: preset.value, shape: shape.value, hair: hair.value })], { type: "application/json" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
</script>

<template>
  <main>
    <header>
      <strong><span>◈</span> Character Studio</strong>
      <label class="button">Wczytaj obraz lub JSON<input hidden type="file" accept="image/*,.json" @change="load"></label>
      <button class="save" @click="save">Zapisz JSON ↓</button>
    </header>
    <section>
      <img v-if="reference" :src="reference" :style="{height: scale+'%', transform: 'translate('+offset[0]+'px,'+offset[1]+'px)'}" alt="">
      <canvas ref="canvas" :style="{ opacity: reference ? alpha/100 : 1 }"
        @pointerdown="canvas?.setPointerCapture($event.pointerId)" @pointermove="drag"
        @wheel.prevent="zoom = Math.min(2.4,Math.max(0.25,zoom*Math.exp(-$event.deltaY*0.001)))" />
      <nav>
        <button v-for="(angle, label) in views" :key="label" :class="{ active: yaw === angle && !pitch }" @click="snap(angle)">{{ label }}</button>
      </nav>
      <footer>
        <button :class="{ active: !clay }" @click="clay = false">Kolor</button>
        <button :class="{ active: clay }" @click="clay = true">Glina</button>
        <button @click="zoom=0.77; snap(0.66)">Reset widoku</button>
      </footer>
      <p v-if="error">{{ error }}</p>
    </section>
    <aside>
      <h2>Proporcje <button @click="reset">Przywróć</button></h2>
      <select v-model="preset" aria-label="Kształt głowy" @change="reset">
        <option v-for="(_, name) in presets" :key="name">{{ name }}</option>
      </select>
      <label class="hair"><input v-model="hair" type="checkbox"> Kolor włosów</label>
      <div v-if="reference">
        <h3>Referencja <button @click="clearImage">Usuń</button></h3>
        <label>Krycie głowy<input v-model.number="alpha" type="range"><output>{{ alpha }}</output></label>
        <label>Skala obrazu<input v-model.number="scale" type="range" min="10" max="1200"><output>{{ scale }}</output></label>
        Shift + przeciągnięcie przesuwa obraz
      </div>
      <div v-for="group in sections" :key="group.name">
        <h3>{{ group.name }}</h3>
        <label v-for="{label,index} in group.fields" :key="label">
          {{ label }}
          <input v-model.number="shape[index]" type="range" min="0" max="100" @dblclick="shape[index] = presets[preset][index]!">
          <output>{{ shape[index] }}</output>
        </label>
      </div>
      <small>Przeciągnij, żeby obrócić. Kółko zmienia zoom. Podwójne kliknięcie suwaka przywraca wartość.</small>
    </aside>
  </main>
</template>

<style scoped>
main {height:100%;display:grid;grid-template:60px minmax(0,1fr) / minmax(0,1fr) 330px;font:14px/1.45 system-ui;color:#eeeae0;background:#191c20;--accent:#f6bf89;accent-color:var(--accent)}
header, h2, h3, label, nav, footer {display:flex;align-items:center;gap:8px}
header {grid-column:1/-1;border-bottom:1px solid #383b40;padding:0 20px}
strong {margin-right:auto;font-size:18px;letter-spacing:-0.6px}
span {color:var(--accent);font-size:23px;margin-right:6px}
button,select,.button {font:500 13px system-ui;color:inherit;background:#292d33;border:1px solid #41454c;padding:7px 12px;border-radius:7px;cursor:pointer}
button:hover,.button:hover {border-color:var(--accent)}
.active,.save {background:var(--accent);color:#281c17;border-color:transparent}
section {position:relative;display:grid;place-items:center;overflow:hidden;background:radial-gradient(ellipse at 50% 43%,#4c5157,#262a30 75%)}
img,canvas {position:absolute}
img {pointer-events:none}
canvas {cursor:grab}
canvas:active {cursor:grabbing}
nav,footer {position:absolute;background:#181b20df;border-radius:10px;padding:4px;gap:2px}
nav {top:18px}
footer {bottom:18px}
nav button:not(.active),footer button:not(.active) {background:transparent;border-color:transparent}
p {position:relative;background:#311;color:#fcc;max-width:90%;padding:12px;white-space:pre-wrap}
aside {overflow-y:auto;padding:20px;scrollbar-color:#555a61 transparent;scrollbar-width:thin}
h2,h3 {justify-content:space-between;margin:0 0 12px}
h2 {font-size:18px}
h3 {font-size:13px;color:var(--accent)}
aside div {border-top:1px solid #383b40;padding:14px 0}
select {width:100%}
label {font-size:13px;height:30px}
label.button {height:auto}
.hair {margin:8px 0}
input[type=range] {width:43%;margin-left:auto;cursor:pointer}
output {width:28px;text-align:right;font:12px monospace;color:#c3c4c6}
small {color:#b4b6bb}
@media(max-width:780px){main{grid-template:54px 48% 1fr / 1fr}header{padding:0 5px}strong{font-size:14px}span{display:none}header .button,header button{padding:5px;font-size:11px}}
</style>
