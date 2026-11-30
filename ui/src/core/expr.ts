/* Expression ids (1–47) come from the shared catalog source/expr-catalog.js (window.ReaderExprCatalog). Wherever
 * this bundle runs, the catalog is loaded before it: the resident controller and the full-version letter both inline
 * it first. It is read at call time and never copied here; without it (a bare preview page) every expression is 1,
 * which is the base art. */
interface ExprCatalog {
  max: number;
  normalizeExprId(raw: unknown): number;
  exprKey(raw: unknown): string;
}

function catalog(): ExprCatalog | null {
  try {
    const c = (window as unknown as { ReaderExprCatalog?: ExprCatalog }).ReaderExprCatalog;
    return c && typeof c.normalizeExprId === 'function' ? c : null;
  } catch { return null; }
}

/** Normalize an expression id into 1–47 for every outfit without remapping. */
export function exprFor(raw: unknown, _appearance?: string): number {
  const c = catalog();
  return c ? c.normalizeExprId(raw) : 1;
}

export function exprMax(): number {
  return catalog()?.max || 47;
}
