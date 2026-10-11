// Bloki promptu postaci: światło, rzut, poza, styl, obiekt. Wspólne dla characters.ts i asset.ts.

export const LIGHTING = `Even neutral studio lighting, plain light grey background.`;

export const POSE = `Full-body 3D character render in reference A-pose: legs straight, feet wide, arms  spread straight, palms facing the thighs. Looking straight forward.`;

// Ujęcie 3/4: obrót opisany przez postać, nie kamerę, i ręce opisane wprost; samo „A-pose” przy obrocie opuszcza ręce.
export const THREE_QUARTER = `Three-quarter view, not a front view: the whole figure is turned 45 degrees towards the left edge of the image, so we see both the front and the right side of the body. The right shoulder is closer to the camera than the left shoulder.`;

export const POSE_TURNED = `Full-body 3D character render in reference A-pose: legs straight, feet wide, both arms spread straight out to the sides at 45 degrees, hands well away from the body. Head facing the same direction as the body.`;

export const SHEET = `Character reference sheet: three full-body views of the same character side by side,
left to right: front view, rear view, left side view, separated by wide empty gaps of plain background.
Same A-pose, scale and height in all three views.`;

export const EDIT = `Turn the character from the reference image into a character reference sheet. Keep the face, hair, clothing, colors and proportions exactly the same.`;

export const STYLE = `1940s noir city style. Sci-fi Atom Punk, retro-futuristic. Realistic proportions.`;

export const CHARACTERS: Record<string, string> = {
  agent_m: "A young man, a resistance agent, in a knee-length dark trench coat, a fedora hat and leather shoes",
  agent_f: "A young woman, a resistance agent, in a belted knee-length trench coat, a beret, trousers and boots",
  watchman: "An older heavyset night watchman in a grey security uniform with a peaked cap and a utility belt",
  patrolman: "A young police patrolman in a dark blue uniform with brass buttons and a peaked cap",
  secretagent: "A Secret Police agent in a long black leather overcoat, a black fedora and black gloves",
  technician: "A lab technician in a white lab coat with round goggles pushed up on the forehead and rubber gloves",
  dutyofficer: "A Secret Police duty officer in a dark uniform tunic with a Sam Browne belt, a holster and a peaked cap worn high on the head",
  handler: "A dog handler of the motorized pursuit squad in a black leather jacket, riding breeches, tall boots and a peaked cap",
  trooper: "An armored lockdown trooper in a steel helmet with a raised visor, a padded grey uniform and a steel breastplate",
  civilian_m: "A middle-aged man, a commuter, in a grey overcoat, a scarf and a flat cap",
  civilian_f: "A young woman, an office clerk, in a knee-length coat, a cloche hat and low-heeled shoes",
};

// Wariant z przezroczystym tłem: qwen-image-2.1 w sd.cpp daje wtedy prawdziwe RGBA (tło alfa ~1–5).
export const LIGHTING_TRANSPARENT = `Even neutral studio lighting. Isolated on a transparent background, PNG with alpha channel, no background.`;

export const SHEET_TRANSPARENT = `Character reference sheet: three full-body views of the same character side by side,
left to right: front view, rear view, left side view, separated by wide empty gaps of transparent background.
Same A-pose, scale and height in all three views.`;

/**
 * Prompt w sekcjach jak w Ideogramie: styl i klimat (wspólne dla zestawu assetów), postać (z tabeli
 * albo z opisu Qwen-VL, `describe.ts --subject`) i rendering (blok techniczny: rzut, poza, światło,
 * tło). Słowa o stylu idą tylko z sekcji stylu: opis z VL wnosił „cartoon” i generator go słuchał.
 */
export interface AssetPrompt {
  style: { aesthetics: string; medium: string; mood: string };
  subject: { summary: string; appearance?: string; clothing?: string; materials?: string; colors?: string };
  rendering: { view: string; pose: string; lighting: string; background: string };
}

export const SLAN_STYLE: AssetPrompt["style"] = {
  aesthetics: "1940s noir city, Sci-fi Atom Punk, retro-futuristic. Realistic proportions.",
  medium: "Full-body 3D character render, detailed game asset, sharp focus, crisp fabric and material detail.",
  mood: "Serious, grounded, cinematic noir.",
};

export const RENDER_34: AssetPrompt["rendering"] = {
  view: THREE_QUARTER,
  pose: POSE_TURNED,
  lighting: "Bright, soft, even studio lighting from the front and slightly above; the face is evenly lit and clearly visible.",
  background: "Isolated on a transparent background, PNG with alpha channel. No background, no floor, no ground and no shadows.",
};

export function renderPrompt({ style, subject, rendering }: AssetPrompt): string {
  const lines = (entries: [string, string | undefined][]) =>
    entries.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n");
  return [
    `STYLE\n${lines([["Aesthetics", style.aesthetics], ["Medium", style.medium], ["Mood", style.mood]])}`,
    `SUBJECT\n${lines([["Summary", subject.summary], ["Appearance", subject.appearance], ["Clothing", subject.clothing], ["Materials", subject.materials], ["Colors", subject.colors]])}`,
    `RENDERING\n${lines([["View", rendering.view], ["Pose", rendering.pose], ["Lighting", rendering.lighting], ["Background", rendering.background]])}`,
  ].join("\n\n");
}

/** Tło do wycięcia kluczem (alpha.ts, chromaKey): przezroczystość qwena przy 768×1024 daje białe łaty. */
export const CHROMA_BACKGROUND = "Solid flat chroma-key green background (#00FF00), evenly lit, no gradient. No floor, no ground and no shadows.";

export const RENDER_34_CHROMA: AssetPrompt["rendering"] = { ...RENDER_34, background: CHROMA_BACKGROUND };

/**
 * Ujęcie z przodu do rzutowania na folię: kamera na osi postaci, długi obiektyw, bo GUI rzutuje ortograficznie.
 * Światło bez cieni i odblasków, żeby kolor rzutu i tekstury Trellisa był kolorem materiału. Tło szare bez
 * podawania koloru, wycinane BiRefNetem: zielony klucz przebarwiał ubrania (płaszcz agent_f oliwkowy zamiast
 * khaki), „Transparent” przy 768×1024 daje alfę w łatach, a pod nią białe tło, które zostawia jasną obwódkę.
 */
export const RENDER_FRONT: AssetPrompt["rendering"] = {
  view: "Front view: the whole figure faces the camera straight on, body, head and feet pointing directly at the camera. Camera at waist height with a long lens, almost no perspective.",
  pose: "Full-body 3D character render in reference A-pose: legs straight, feet slightly apart, both arms spread straight out to the sides at 45 degrees, hands well away from the body. Looking straight forward.",
  lighting: "Flat unshaded illumination, completely delit, zero directional light, zero specular highlights, no cast shadows, no ambient occlusion, completely even tone across all angles.",
  background: "Solid neutral gray",
};

export const RENDER_SHEET_CHROMA: AssetPrompt["rendering"] = {
  view: `Character reference sheet: three full-body views of the same character side by side,
left to right: front view, rear view, left side view, separated by wide empty gaps of the green background.
Same A-pose, scale and height in all three views.`,
  pose: POSE,
  lighting: RENDER_34.lighting,
  background: CHROMA_BACKGROUND,
};
