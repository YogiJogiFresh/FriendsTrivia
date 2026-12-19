// CSS columns overflow horizontally. Ignore subpixel rounding at the right edge.
export function pageCount({ scrollWidth, clientWidth }: Pick<HTMLElement, 'scrollWidth' | 'clientWidth'>) {
  return clientWidth ? Math.max(1, Math.ceil((scrollWidth - 1) / clientWidth)) : 1
}

export function displayPages(summary: number, primary: number, secondary: number, paired: boolean,
  standingsGap = 0, answersGap = 0) {
  const pages: { summary?: number; primary?: number; secondary?: number; primaryShift?: number; secondaryShift?: number }[] = []
  for (let i = 0; i < summary; i++) pages.push({ summary: i })
  if (paired) {
    // Center the combined occupied width, closing the unused space between panels.
    const margin = (standingsGap + answersGap) / 2
    pages.push({ primary: 0, secondary: 0, primaryShift: margin, secondaryShift: margin - standingsGap })
    return pages
  }
  for (let i = 0; i < Math.max(primary, secondary); i++) {
    if (i < primary) pages.push({ primary: i, primaryShift: i === primary - 1 ? standingsGap / 2 : 0 })
    if (i < secondary) pages.push({ secondary: i })
  }
  return pages
}
