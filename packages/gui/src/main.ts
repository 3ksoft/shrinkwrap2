import { createApp } from "vue";
import "./style.css";

const page = new URLSearchParams(location.search).has("studio") ? import("./studio/Studio.vue") : import("./App.vue");
void page.then(({ default: App }) => createApp(App).mount("#app"));
