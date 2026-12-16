// Model kontrolek GUI: jeden stan widoku i tabela akcji. Przycisk i skrót wołają tę samą akcję,
// a panel pomocy powstaje z tabeli, więc nowa funkcja to nowa akcja albo nowy tryb wyświetlania,
// a nie kolejny checkbox czy litera obsłużona osobno.
import { reactive } from "vue";
import { FOIL_DISPLAYS, TARGET_DISPLAYS, type ObjectName, type SelectMode, type View } from "./renderer";

export type Vec3 = [number, number, number];

export interface UiState {
  view: View;
  /** Id zaznaczone na aktywnym obiekcie (1-based, 0 = brak). */
  selection: Vec3;
  /** Panel pomocy rozwinięty. */
  help: boolean;
}

export const OBJECTS: ObjectName[] = ["target", "foil"];
export const DISPLAYS = { target: TARGET_DISPLAYS, foil: FOIL_DISPLAYS } as const;
export const SELECT_MODES: { mode: SelectMode; label: string }[] = [
  { mode: 1, label: "vertex" },
  { mode: 2, label: "edge" },
  { mode: 3, label: "face" },
];

export interface Action {
  id: string;
  label: string;
  /** `KeyboardEvent.key`. */
  key: string;
  run: () => void;
}

/** Gesty myszy na canvasie: tylko opis do panelu pomocy, obsługa jest w `attachPointer`. */
export const POINTER_HINTS = ["drag: orbit", "wheel: zoom", "click: select", "right-click: center"];

export function createUi(): UiState {
  return reactive({
    view: { active: "target", mode: 1, target: "appearance", foil: "glass", wire: true },
    selection: [0, 0, 0],
    help: false,
  });
}

/** Akcje z efektami poza stanem: zmiana zaznaczenia idzie do silnika, kamera żyje poza Vue. */
export function createActions(ui: UiState, effects: { select: (ids: Vec3) => void; resetCamera: () => void; build: () => void }): Action[] {
  const clearSelection = () => {
    ui.selection = [0, 0, 0];
    effects.select(ui.selection);
  };
  return [
    {
      id: "toggle-active",
      label: "target / foil",
      key: "Tab",
      run: () => {
        ui.view.active = ui.view.active === "target" ? "foil" : "target";
        clearSelection();
      },
    },
    ...SELECT_MODES.map(({ mode, label }) => ({
      id: `select-${label}`,
      label,
      key: String(mode),
      run: () => {
        ui.view.mode = mode;
        clearSelection();
      },
    })),
    { id: "build", label: "build foil", key: "b", run: effects.build },
    { id: "reset-camera", label: "reset camera", key: "r", run: effects.resetCamera },
    { id: "toggle-help", label: "help", key: "?", run: () => (ui.help = !ui.help) },
  ];
}
