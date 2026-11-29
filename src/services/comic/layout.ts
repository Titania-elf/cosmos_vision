import { z } from 'zod';

import { isComicPageCount, MAX_COMIC_PAGES } from '@/constants/comic';
import { MOSS_NATIVE_LAYOUT_COORD_SPACE, MOSS_NORMALIZED_CANVAS_SIZE } from '@/services/comfyui/moss-layout';
import { selectFinalPromptOutput } from '@/services/image-composition';

const description = (max: number) => z.string().min(1).max(max).refine(value => Boolean(value.trim()));
const characterId = z.string().regex(/^[a-z0-9_-]{1,32}$/);
const lettering = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('speech'), speaker: characterId, text: description(128) }),
  z.object({ kind: z.literal('caption'), text: description(128) }),
]);
const panelSchema = z.object({
  scene: description(900),
  cast: z.array(z.object({ id: characterId, state: description(300) })).max(6),
  lettering: z.array(lettering).max(2),
});
const comicPlanSchema = z.object({
  style: description(600),
  characters: z.array(z.object({ id: characterId, appearance: description(450) })).max(24),
  pages: z.array(z.object({ panels: z.array(panelSchema).min(1).max(4) })).min(1).max(MAX_COMIC_PAGES),
});

export type ComicPlan = z.infer<typeof comicPlanSchema>;
type Panel = z.infer<typeof panelSchema>;
type Box = [left: number, top: number, right: number, bottom: number];
interface ComicCanvas {
  width: number;
  height: number;
}

export type ComicPromptLayout =
  | { layoutMode: 'native' }
  | { layoutMode: 'absolute'; canvas: ComicCanvas }
  | { layoutMode: 'caption' };

interface MossLayoutItem {
  label: 'object' | 'text';
  caption: string;
  bbox: Box;
  text?: string;
}

const PANEL_GRIDS: Record<number, Box[]> = {
  1: [[0, 0, 1, 1]],
  2: [[0, 0, 1, 0.5], [0, 0.5, 1, 1]],
  3: [[0, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]],
  4: [[0, 0, 0.5, 0.5], [0.5, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]],
};
const PANEL_POSITIONS: Record<number, string[]> = {
  1: ['Full page'],
  2: ['Top wide panel', 'Bottom wide panel'],
  3: ['Top wide panel', 'Bottom-left panel', 'Bottom-right panel'],
  4: ['Top-left panel', 'Top-right panel', 'Bottom-left panel', 'Bottom-right panel'],
};

/** 独立于选段的 TAG 提取规则，每轮一次性计划准确的页数。 */
export function buildComicOutputContract(pageCount: number): string {
  return `只返回一份合法 JSON，可用 <output> 包裹。pages 按阅读顺序排列，必须恰好有 ${pageCount} 项，每一项将独立生成一张图片。画布尺寸由生图工作流决定，不要输出尺寸或坐标。
基于本楼完整正文规划全部页。每一页都要承接上一页的剧情和人物状态，不使用「同上」代替画面细节。继承的条目用于补充人物、背景和风格；若含与漫画冲突的单图任务或 Tag 输出约定，以本条的漫画任务和 JSON 结构为准。
结构示例（仅说明字段，不能借用示例剧情、文字或页数）：
{"style":"Warm watercolor comic, fine ink outlines","characters":[{"id":"rider","appearance":"Short black hair, round glasses"}],"pages":[{"panels":[{"scene":"At dusk, the rider stands beside a bicycle and looks back.","cast":[{"id":"rider","state":"Yellow raincoat, holding a blue umbrella"}],"lettering":[{"kind":"speech","speaker":"rider","text":"等等！"}]}]}]}
每页 1–4 格；2 格上下排，3 格上方一格、下方左右两格，4 格按 2×2 从左到右、从上到下。每格的 scene 只写可画的事件；cast 只列该格实际入镜人物，id 对应 characters 中同一人的唯一小写英文标识，state 写当时的服装、道具或外观状态。无人时 cast 为 []。
lettering 按格内阅读顺序列出最多两条必要的短原文。无字时为 []。台词使用 kind:"speech" 和当前格出场者的 speaker；旁白用 kind:"caption"，不填 speaker。不要在 scene 中复述要画的文字。只写分镜，不输出坐标、思考过程或其他字段。`;
}

/** 校验 LLM 的全部分镜，不依赖工作流或画布尺寸。 */
export function parseComicPlan(rawText: string, story: string, pageCount: number): ComicPlan {
  if (!isComicPageCount(pageCount)) throw new Error(`漫画张数必须为 1–${MAX_COMIC_PAGES} 的整数`);
  const plan = readComicPlan(rawText);
  if (plan.pages.length !== pageCount) {
    throw new Error(`需要 ${pageCount} 页漫画，规划实际返回 ${plan.pages.length} 页，请重新生成`);
  }
  const characters = new Map(plan.characters.map(character => [character.id, character.appearance]));
  if (characters.size !== plan.characters.length) throw new Error('漫画规划包含重复的人物标识，请重新生成');
  const source = removeWhitespace(story);
  plan.pages.forEach((page, index) => {
    for (const panel of page.panels) validatePanel(panel, characters, source, index + 1);
  });
  return plan;
}

/** 分镜已经就绪，按实际工作流支持的输入格式编译每一页。 */
export function compileComicPrompts(plan: ComicPlan, layout: ComicPromptLayout): string[] {
  const characters = new Map(plan.characters.map(character => [character.id, character.appearance]));
  const canvas = layout.layoutMode === 'absolute' ? layout.canvas : undefined;
  return plan.pages.map(({ panels }) => layout.layoutMode === 'caption'
    ? compileMossCaption(panels, plan.style, characters)
    : compileMossPage(panels, plan.style, characters, canvas),
  );
}

/** 画布未知时仍可使用 MOSS 的自然语言输入，不猜测像素位置。 */
function compileMossCaption(panels: readonly Panel[], style: string, characters: ReadonlyMap<string, string>): string {
  const positions = PANEL_POSITIONS[panels.length];
  const scenes = panels.map((panel, index) => {
    const lettering = panel.lettering.map(entry => entry.kind === 'speech'
      ? `A clearly legible speech bubble pointing toward ${entry.speaker} (${characters.get(entry.speaker)}) reads exactly ${JSON.stringify(entry.text)}.`
      : `A clearly legible rectangular narration box reads exactly ${JSON.stringify(entry.text)}.`,
    );
    return [`${positions[index]}: ${describePanelScene(panel, characters)}`, ...lettering].join(' ');
  });
  return [describeComicPage(style, panels.length), ...scenes].join('\n\n');
}

function readComicPlan(rawText: string): ComicPlan {
  const finalOutput = selectFinalPromptOutput(rawText);
  const json = (finalOutput.match(/<output>([\s\S]*?)<\/output>/i)?.[1] ?? finalOutput)
    .trim()
    .replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('漫画规划未返回完整的 JSON，请重新生成');
  }
  const result = comicPlanSchema.safeParse(data);
  if (!result.success) {
    const field = result.error.issues[0]?.path.join('.') || '根对象';
    throw new Error(`漫画规划格式有误（${field}），请检查漫画预设或重新生成`);
  }
  return result.data;
}

function removeWhitespace(value: string): string {
  return value.replace(/\s+/g, '');
}

function validatePanel(panel: Panel, characters: ReadonlyMap<string, string>, source: string, page: number): void {
  const cast = new Set(panel.cast.map(character => character.id));
  if (cast.size !== panel.cast.length || [...cast].some(id => !characters.has(id))) {
    throw new Error(`第 ${page} 页的出场人物与全局人物设定不符，请重新生成`);
  }
  for (const entry of panel.lettering) {
    if (entry.kind === 'speech' && !cast.has(entry.speaker)) {
      throw new Error(`第 ${page} 页的台词未绑定到该格出场者，请重新生成`);
    }
    if (!source.includes(removeWhitespace(entry.text))) {
      throw new Error(`第 ${page} 页包含不在原回复中的文字，请重新生成`);
    }
  }
}

function describeComicPage(style: string, panelCount: number): string {
  return `${style}\nOne complete comic page, exactly ${panelCount} framed panel(s): ${PANEL_POSITIONS[panelCount].join(', ')}. Read left to right, then top to bottom. Clean white gutters and no lettering outside the specified balloons or narration boxes.`;
}

function describePanelScene(panel: Panel, characters: ReadonlyMap<string, string>): string {
  const cast = panel.cast.map(({ id, state }) => `${id}: ${characters.get(id)}; ${state}`).join('. ');
  return `${panel.scene}${cast ? ` Visible characters: ${cast}.` : ''}`;
}

function compileMossPage(
  panels: readonly Panel[],
  style: string,
  characters: ReadonlyMap<string, string>,
  canvas?: ComicCanvas,
): string {
  // 1000×1000 只是相对坐标的刻度，不是目标出图分辨率。
  const layoutSpace = canvas ?? { width: MOSS_NORMALIZED_CANVAS_SIZE, height: MOSS_NORMALIZED_CANVAS_SIZE };
  const items: MossLayoutItem[] = [];
  const positions = PANEL_POSITIONS[panels.length];
  const grid = PANEL_GRIDS[panels.length];
  panels.forEach((panel, index) => {
    const box = getPanelBox(grid[index], layoutSpace);
    const position = positions[index];
    items.push({
      label: 'object',
      caption: `${position} with its own clean frame. ${describePanelScene(panel, characters)}`,
      bbox: toMossBox(box, canvas),
    });
    panel.lettering.forEach((entry, textIndex) => {
      items.push({
        label: 'text',
        caption: entry.kind === 'speech'
          ? `${position}: clearly legible lettering in a white speech balloon, tail pointing toward ${entry.speaker} (${characters.get(entry.speaker)}).`
          : `${position}: clearly legible lettering in a neat rectangular narration box.`,
        text: entry.text,
        bbox: toMossBox(getLetteringBox(box, textIndex, panel.lettering.length), canvas),
      });
    });
  });
  return JSON.stringify({
    summary: {
      meta: ['comic'],
      canvas: panels.length === 1 ? 'single' : 'multi_panel',
      caption: describeComicPage(style, panels.length),
    },
    items,
    bbox_coord_space: canvas ? 'abs_centralized' : MOSS_NATIVE_LAYOUT_COORD_SPACE,
    bbox_format: 'yxyx',
  });
}

function getPanelBox([left, top, right, bottom]: Box, { width, height }: ComicCanvas): Box {
  const inset = Math.max(1, Math.round(Math.min(width, height) * 0.012));
  return [left * width + inset, top * height + inset, right * width - inset, bottom * height - inset];
}

function getLetteringBox([left, top, right, bottom]: Box, index: number, count: number): Box {
  const width = right - left;
  const height = bottom - top;
  const slot = width / count;
  const pad = width * 0.055;
  return [left + index * slot + pad, top + height * 0.07, left + (index + 1) * slot - pad, top + height * 0.36];
}

/** 原生节点接收左上角原点的相对坐标；直传 JSON 用画布中心原点的绝对像素。 */
function toMossBox([left, top, right, bottom]: Box, canvas?: ComicCanvas): Box {
  if (!canvas) return [top, left, bottom, right];
  const { width, height } = canvas;
  return [Math.floor(top) - height / 2, Math.floor(left) - width / 2, Math.ceil(bottom) - height / 2, Math.ceil(right) - width / 2];
}
