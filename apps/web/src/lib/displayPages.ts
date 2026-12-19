// CSS columns overflow horizontally. Ignore subpixel rounding at the right edge.
export function pageCount({ scrollWidth, clientWidth }: Pick<HTMLElement, 'scrollWidth' | 'clientWidth'>) {
  return clientWidth ? Math.max(1, Math.ceil((scrollWidth - 1) / clientWidth)) : 1
}

export function displayPages(summary: number, primary: number, secondary: number, paired: boolean) {
  const pages: { summary?: number; primary?: number; secondary?: number }[] = []
  for (let i = 0; i < summary; i++) pages.push({ summary: i })
  if (paired) return [...pages, { primary: 0, secondary: 0 }]
  for (let i = 0; i < Math.max(primary, secondary); i++) {
    if (i < primary) pages.push({ primary: i })
    if (i < secondary) pages.push({ secondary: i })
  }
  return pages
}
