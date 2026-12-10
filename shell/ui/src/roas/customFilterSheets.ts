export type FilterSheetOp =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'startsWith'
  | 'notStartsWith'
  | 'endsWith'
  | 'notEndsWith'
  | 'contains'
  | 'notContains';

export const FILTER_OP_OPTIONS: { value: FilterSheetOp; label: string }[] = [
  { value: 'eq', label: '等于' },
  { value: 'neq', label: '不等于' },
  { value: 'gt', label: '大于' },
  { value: 'gte', label: '大于或等于' },
  { value: 'lt', label: '小于' },
  { value: 'lte', label: '小于或等于' },
  { value: 'startsWith', label: '开头是' },
  { value: 'notStartsWith', label: '开头不是' },
  { value: 'endsWith', label: '结尾是' },
  { value: 'notEndsWith', label: '结尾不是' },
  { value: 'contains', label: '包含' },
  { value: 'notContains', label: '不包含' },
];

export interface FilterSheetCondition {
  column: string;
  op: FilterSheetOp;
  value: string;
}

export interface CustomFilterSheetTemplate {
  id: string;
  name: string;
  logic: 'AND' | 'OR';
  conditions: FilterSheetCondition[];
}

export interface BuiltCustomFilterSheet {
  id: string;
  name: string;
  rows: any[][];
  columnColors?: (string | undefined)[];
  hitCount: number;
}

const BASE_FILTER_TPL_KEY = 'roas_merge_custom_filter_templates';
const BASE_ACTIVE_FILTER_IDS_KEY = 'roas_merge_active_filter_ids';

export function loadCustomFilterTemplates(scopedKey: string): CustomFilterSheetTemplate[] {
  try {
    const raw = localStorage.getItem(scopedKey);
    return raw ? (JSON.parse(raw) as CustomFilterSheetTemplate[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomFilterTemplates(scopedKey: string, list: CustomFilterSheetTemplate[]) {
  localStorage.setItem(scopedKey, JSON.stringify(list));
}

export function loadActiveFilterIds(scopedKey: string): string[] {
  try {
    const raw = localStorage.getItem(scopedKey);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function saveActiveFilterIds(scopedKey: string, ids: string[]) {
  localStorage.setItem(scopedKey, JSON.stringify(ids));
}

export { BASE_FILTER_TPL_KEY, BASE_ACTIVE_FILTER_IDS_KEY };

function parseFilterNum(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw ?? '').trim().replace(/[$,€£¥,\s%]/g, '');
  if (!s || s === '-' || s === '--') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function matchFilterCondition(cellVal: unknown, cond: FilterSheetCondition): boolean {
  const targetStr = String(cond.value ?? '').trim();
  const cellStr = String(cellVal ?? '').trim();
  const cellLower = cellStr.toLowerCase();
  const targetLower = targetStr.toLowerCase();

  switch (cond.op) {
    case 'eq': {
      const n1 = parseFilterNum(cellVal);
      const n2 = parseFilterNum(targetStr);
      if (n1 !== null && n2 !== null) return n1 === n2;
      return cellLower === targetLower;
    }
    case 'neq': {
      const n1 = parseFilterNum(cellVal);
      const n2 = parseFilterNum(targetStr);
      if (n1 !== null && n2 !== null) return n1 !== n2;
      return cellLower !== targetLower;
    }
    case 'gt': {
      const n1 = parseFilterNum(cellVal);
      const n2 = parseFilterNum(targetStr);
      return n1 !== null && n2 !== null && n1 > n2;
    }
    case 'gte': {
      const n1 = parseFilterNum(cellVal);
      const n2 = parseFilterNum(targetStr);
      return n1 !== null && n2 !== null && n1 >= n2;
    }
    case 'lt': {
      const n1 = parseFilterNum(cellVal);
      const n2 = parseFilterNum(targetStr);
      return n1 !== null && n2 !== null && n1 < n2;
    }
    case 'lte': {
      const n1 = parseFilterNum(cellVal);
      const n2 = parseFilterNum(targetStr);
      return n1 !== null && n2 !== null && n1 <= n2;
    }
    case 'startsWith':
      return targetLower !== '' && cellLower.startsWith(targetLower);
    case 'notStartsWith':
      return targetLower === '' || !cellLower.startsWith(targetLower);
    case 'endsWith':
      return targetLower !== '' && cellLower.endsWith(targetLower);
    case 'notEndsWith':
      return targetLower === '' || !cellLower.endsWith(targetLower);
    case 'contains':
      return targetLower !== '' && cellLower.includes(targetLower);
    case 'notContains':
      return targetLower === '' || !cellLower.includes(targetLower);
    default:
      return true;
  }
}

export function buildCustomFilterSheets(
  judgedSheets: Array<{ rows: any[][]; columnColors?: (string | undefined)[] }>,
  templates: CustomFilterSheetTemplate[],
  activeIds: string[],
): BuiltCustomFilterSheet[] {
  if (!judgedSheets.length || !activeIds.length) return [];
  const activeSet = new Set(activeIds);
  const enabledTemplates = templates.filter((t) => activeSet.has(t.id) && t.conditions.length > 0);
  if (!enabledTemplates.length) return [];

  const out: BuiltCustomFilterSheet[] = [];
  for (const tpl of enabledTemplates) {
    let baseHeader: any[] | null = null;
    let baseColors: (string | undefined)[] | undefined;
    const matchedRows: any[][] = [];

    for (const sh of judgedSheets) {
      if (!Array.isArray(sh.rows) || sh.rows.length < 2) continue;
      const header = sh.rows[0];
      if (!baseHeader) {
        baseHeader = header;
        baseColors = sh.columnColors;
      }
      const headerMap = new Map<string, number>();
      header.forEach((h: any, idx: number) => {
        const name = String(h ?? '').trim();
        if (name && !headerMap.has(name)) headerMap.set(name, idx);
      });

      for (const row of sh.rows.slice(1)) {
        const evalCond = (cond: FilterSheetCondition): boolean => {
          const colName = String(cond.column || '').trim();
          let colIdx = headerMap.get(colName);
          if (colIdx === undefined) {
            const lower = colName.toLowerCase();
            for (const [k, v] of headerMap.entries()) {
              if (k.toLowerCase() === lower || k.toLowerCase().endsWith(lower)) {
                colIdx = v;
                break;
              }
            }
          }
          if (colIdx === undefined) return false;
          return matchFilterCondition(row[colIdx], cond);
        };
        const hit = tpl.logic === 'OR' ? tpl.conditions.some(evalCond) : tpl.conditions.every(evalCond);
        if (hit) matchedRows.push(row);
      }
    }

    if (baseHeader) {
      out.push({
        id: tpl.id,
        name: tpl.name,
        rows: [baseHeader, ...matchedRows],
        columnColors: baseColors,
        hitCount: matchedRows.length,
      });
    }
  }
  return out;
}
