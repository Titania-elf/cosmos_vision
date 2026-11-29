export type ComicPanelBox = readonly [left: number, top: number, right: number, bottom: number];

export interface ComicPageLayout {
  description: string;
  panels: readonly { position: string; box: ComicPanelBox }[];
}

/** 每行等分宽度，行高用页面比例表示；按从上到下、同排从左到右排列。 */
type PageRow = [bottom: number, firstPanel: string, ...otherPanels: string[]];

function createPageLayout(description: string, ...rows: PageRow[]): ComicPageLayout {
  const panels = rows.flatMap(([bottom, ...positions], index) => {
    const top = rows[index - 1]?.[0] ?? 0;
    const columns = positions.length;
    return positions.map((position, column) => ({
      position,
      box: [column / columns, top, (column + 1) / columns, bottom] as const,
    }));
  });
  return { description, panels };
}

const PAGE_LAYOUTS = {
  single: createPageLayout('整页一格', [1, 'Full page']),
  two_stacked: createPageLayout('上下等高', [0.5, 'Top wide panel'], [1, 'Bottom wide panel']),
  two_top_focus: createPageLayout('上大下小', [0.62, 'Large top full-width panel'], [1, 'Short bottom full-width panel']),
  two_bottom_focus: createPageLayout('上小下大', [0.38, 'Short top full-width panel'], [1, 'Large bottom full-width panel']),
  three_top_wide: createPageLayout(
    '上方通栏、下方两格',
    [0.5, 'Top wide panel'],
    [1, 'Bottom-left panel', 'Bottom-right panel'],
  ),
  three_bottom_wide: createPageLayout(
    '上方两格、下方通栏',
    [0.5, 'Top-left panel', 'Top-right panel'],
    [1, 'Bottom wide panel'],
  ),
  four_grid: createPageLayout(
    '等大的 2×2',
    [0.5, 'Top-left panel', 'Top-right panel'],
    [1, 'Bottom-left panel', 'Bottom-right panel'],
  ),
  four_top_wide: createPageLayout(
    '上方通栏大格、下方三小格',
    [0.62, 'Large top full-width panel'],
    [1, 'Small bottom-left panel', 'Small bottom-center panel', 'Small bottom-right panel'],
  ),
  four_bottom_wide: createPageLayout(
    '上方三小格、下方通栏大格',
    [0.38, 'Small top-left panel', 'Small top-center panel', 'Small top-right panel'],
    [1, 'Large bottom full-width panel'],
  ),
};

type ComicPageLayoutId = keyof typeof PAGE_LAYOUTS;
export const COMIC_PAGE_LAYOUT_IDS = Object.keys(PAGE_LAYOUTS) as ComicPageLayoutId[];

/** 旧分镜缺省的排法保持不变。 */
const DEFAULT_LAYOUT_IDS: Partial<Record<number, ComicPageLayoutId>> = {
  1: 'single',
  2: 'two_stacked',
  3: 'three_top_wide',
  4: 'four_grid',
};

export const COMIC_PAGE_LAYOUT_OPTIONS = Object.keys(DEFAULT_LAYOUT_IDS).map(count => {
  const options = COMIC_PAGE_LAYOUT_IDS
    .filter(id => PAGE_LAYOUTS[id].panels.length === Number(count))
    .map(id => `"${id}"（${PAGE_LAYOUTS[id].description}）`);
  return `  - ${count} 格：${options.join('、')}。`;
}).join('\n');

/** 版式选错时保留格数和格序，只回退同格数的默认版式。 */
export function resolveComicPageLayout(panelCount: number, id?: ComicPageLayoutId): ComicPageLayout {
  const preferred = id ? PAGE_LAYOUTS[id] : undefined;
  if (preferred?.panels.length === panelCount) return preferred;
  const fallback = DEFAULT_LAYOUT_IDS[panelCount];
  if (!fallback) throw new Error('漫画每页必须包含 1–4 格');
  return PAGE_LAYOUTS[fallback];
}
