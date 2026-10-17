#!/usr/bin/env bun
/**
 * Prompt enhancer qwen-image-2.1: prompt systemowy z wagami (`pe_prompt.txt`) przez Qwen3.5-9B z dyfuzora. Brief w
 * sekcjach (prompts.ts, renderPrompt) z proporcjami ujęcia wraca jako jeden akapit opisu gotowego obrazu.
 * Bez rozumowania i bez schemy: z rozumowaniem 9B wyczerpuje 8k tokenów (ponad 200 s) i ucina odpowiedź, a bez
 * proporcji w briefie wybiera 3:2 dla postaci w pionie.
 *
 *   bun enhance.ts --id agent_f
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { complete, extractJson } from "/home/kr/Projects/laboratorium/dyfuzor/src/ai/llama";

const PE_PROMPT = join(homedir(), "Models/qwen-image-2.1/pe_prompt.txt");

/** `ratio` jak w pe_prompt, np. "3:4". */
export async function enhancePrompt(brief: string, ratio: string, seed: number): Promise<string> {
  const result = await complete({
    model: "qwen3.5-9b",
    system: readFileSync(PE_PROMPT, "utf8"),
    prompt: `${brief}\n\nAspect ratio ${ratio}.`,
    thinking: false,
    maxTokens: 2048,
    ctxSize: 8192,
    seed,
  });
  const json = extractJson(result.text) as { rewritten_prompt?: string } | undefined;
  if (!json?.rewritten_prompt) throw new Error(`enhancer bez rewritten_prompt:\n${result.text}`);
  return json.rewritten_prompt;
}

if (import.meta.main) {
  const { BARE_HEAD, CHARACTERS, RENDER_FRONT, renderPrompt, SLAN_STYLE } = await import("./prompts");
  const { values } = parseArgs({ options: { id: { type: "string", default: "agent_f" }, seed: { type: "string", default: "1" } } });
  const brief = renderPrompt({ style: SLAN_STYLE, subject: { summary: CHARACTERS[values.id!]!, appearance: BARE_HEAD }, rendering: RENDER_FRONT });
  const started = Date.now();
  const prompt = await enhancePrompt(brief, "3:4", Number(values.seed));
  console.log(`${((Date.now() - started) / 1000).toFixed(0)} s\n\n${prompt}`);
}
