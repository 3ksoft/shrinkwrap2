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
  agent_m: "A young man, a resistance agent, bare-headed with short slicked-back dark hair, in a knee-length dark trench coat and leather shoes",
  agent_f: "A young woman, a resistance agent, bare-headed with dark hair pinned in a low bun, in a belted knee-length trench coat, trousers and boots",
  watchman: "An older heavyset night watchman, bare-headed with short grey hair, in a grey security uniform with a utility belt",
  patrolman: "A young police patrolman, bare-headed with short neatly combed hair, in a dark blue uniform with brass buttons",
  secretagent: "A Secret Police agent, bare-headed with slicked-back black hair, in a long black leather overcoat and black gloves",
  technician: "A lab technician, bare-headed with short tidy hair, in a white lab coat and rubber gloves",
  dutyofficer: "A Secret Police duty officer, bare-headed with short side-parted hair, in a dark uniform tunic with a Sam Browne belt and a holster",
  handler: "A dog handler of the motorized pursuit squad, bare-headed with close-cropped hair, in a black leather jacket, riding breeches and tall boots",
  trooper: "An armored lockdown trooper, bare-headed with close-cropped hair, in a padded grey uniform and a steel breastplate",
  civilian_m: "A middle-aged man, a commuter, bare-headed with short greying hair, in a grey overcoat and a scarf",
  civilian_f: "A young woman, an office clerk, bare-headed with short wavy bobbed hair, in a knee-length coat and low-heeled shoes",
};

/** Postać z tabeli ma głowę bez nakrycia: włosy w opisie postaci, tu tylko wyliczenie nakryć, których ma nie być. */
export const BARE_HEAD = "No headwear of any kind: no hat, cap, beret, helmet, hood, goggles or glasses. The hair covers the crown of the head as usual.";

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
  mood: "Serious, grounded, cinematic noir in full colour: natural, muted period colours, not black and white.",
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

/** Przedmioty slana (slan/tools/gen-assets.ts, zestaw props). */
export const PROPS: Record<string, string> = {
  radio: "a vacuum-tube radio cabinet, walnut wood with a brass grille",
  safe: "a heavy steel office",
  streetlamp: "a cast-iron Art Deco street lamp",
  phonebooth: "a public telephone booth",
  desk: "a wooden office desk with nothing on top",
  cabinet: "a small steel filing cabinet with two drawers and brass handles",
  scanner: "a security scanner gate",
  policecar: "a streamlined black police sedan with a single roof siren",
  revolver: "a steel revolver",
  atompistol: "atomic ray pistol",
  radioset: "a military radio transceiver on a small wooden table",
  alarmbell: "a wall-mounted red alarm telephone",
  fusebox: "a wall-mounted grey steel fuse box with its door open, porcelain fuses inside and a big lever switch on the side",
  boiler: "a coal-fired cast-iron basement boiler",
  crates: "a stack of three wooden shipping crates",
  container: "a large steel shipping container",
  crate: "a single wooden shipping crate",
  barrel: "a steel oil drum",
  trashcan: "a metal trash can with a lid",
  firehydrant: "a red cast-iron fire hydrant",
  bench: "a long wooden railway station waiting-room bench with cast-iron legs and armrests",
  luggagecart: "a railway station luggage trolley with two iron wheels carrying a stack of leather suitcases",
  prototube: "a prototype vacuum tube: a large glass valve with copper electrodes, lying in an open padded leather case",
  hypnocrystal: "a crystal embedded in a metal base",
  bracelet: "a metal bracelet with a small embedded brass inlays",
  lamp: "A desk lamp",
  typewriter: "A mechanical typewriter with a black metal body and round keys.",
  chapel: "a small whitewashed stone chapel with a domed bell tower and a red tiled roof",
  // The Miner (theminer/assets/prompts.ts — tam pełne prompty ujęć; tu tylko krótki opis przy --image).
  miner_winch: "a hand-cranked wooden mine windlass with a rope drum on two trestles",
  miner_barrel: "an oak barrel with iron hoops lying on a wooden cradle",
  miner_altar: "a small altar carved from grey-white rock salt with a salt cross",
};

export const PROP_STYLE: AssetPrompt["style"] = {
  aesthetics: SLAN_STYLE.aesthetics.replace(" Realistic proportions.", ""),
  medium: "3D game asset render of a single isolated object, detailed, sharp focus, crisp material detail.",
  mood: SLAN_STYLE.mood,
};

const FRONT_LOOK = `<image2> supplies the appearance only: the materials, colors, markings and lettering of the object, seen there from another angle.`;
const FRONT_KEEP = `Keep the composition and framing of <image1> unchanged: the outline, position and size of the object and the position and size of every part stay exactly as in <image1>. Strict orthographic front view: only the front of the object is visible, not its sides or top. Plain neutral gray background, flat even lighting with no shadows.`;

/**
 * Ujęcie z przodu przedmiotu jako edit z dwiema referencjami: model Trellisa w rzucie z przodu (`front-canvas.ts`) jest
 * płótnem, które trzyma obrys i układ części, a ujęcie 3/4 daje wygląd. Bez opisu przedmiotu, ten sam dla każdego.
 * Na płótnie z głębią qwen-image-2.1-turbo (biurko nixie, seed 1, też z wyrównanym histogramem) przerysował samą mapę
 * w bieli, bez wyglądu z 3/4.
 */
export const FRONT_FROM_CANVAS: Record<"model" | "depth", string> = {
  model: `Redraw <image1> with the look of the object in <image2>. <image1> is the canvas: a rough low-detail 3D render seen exactly from the front, which fixes the outline, shape and layout of every part. ${FRONT_LOOK} Make it a sharp, detailed, high-quality 3D render. ${FRONT_KEEP}`,
  depth: `Render the object from <image2> into the depth map <image1>. <image1> is the canvas: a depth map of the object seen exactly from the front, brighter is closer, which fixes the outline, shape and layout of every part. ${FRONT_LOOK} ${FRONT_KEEP}`,
};

/** Przedmiot w ujęciu z przodu (jak RENDER_FRONT) albo 3/4 z góry, które pokazuje bok i wierzch dla Trellisa. */
export const PROP_RENDER: Record<string, AssetPrompt["rendering"]> = {
  front: {
    view: "Front view: the object faces the camera straight on, camera at the height of the object's centre with a long lens, almost no perspective.",
    pose: "The whole object is in frame and centred, with empty space around it; nothing else is in the image.",
    lighting: RENDER_FRONT.lighting,
    background: RENDER_FRONT.background,
  },
  "34": {
    view: "Three-quarter view from above: the camera is turned 45 degrees to the side and looks down at about 30 degrees, so the front, one side and the top of the object are visible. Long lens, little perspective.",
    pose: "The whole object is in frame and centred, with empty space around it; nothing else is in the image.",
    lighting: RENDER_FRONT.lighting,
    background: RENDER_FRONT.background,
  },
};
