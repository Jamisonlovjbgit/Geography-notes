/** Lay the newest page over what is already loaded. Whatever the page should contain but does not has been deleted. */
export function merge<T extends { id: number }>(old: T[], page: T[], whole: boolean): T[] {
  if (!page.length) return whole ? [] : old;
  const from = whole ? 0 : Math.min(...page.map((l) => l.id));
  return [...old.filter((l) => l.id < from), ...page].sort((a, b) => a.id - b.id);
}
