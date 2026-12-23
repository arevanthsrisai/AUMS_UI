export function readAbsences(term, visibleOnly = false, doc = document) {
  if (doc === document && (location.origin !== 'https://students.amrita.edu' || location.pathname !== '/client/absent-report')) return null;
  const select = doc.querySelector('select[name="academic_term_id"]');
  const selected = visibleOnly ? select?.selectedOptions[0] : select?.querySelector('option[selected]');
  if (!selected || selected.value !== term) return null;
  const visible = (element) => !visibleOnly || (element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible');
  const text = (cell) => (visible(cell) ? (visibleOnly ? cell.innerText : cell.textContent) : '').replace(/\s+/g, ' ').trim();
  const header = (table) => [...(table.rows[0]?.cells ?? [])].map(cell => text(cell).toLowerCase()).join('|');
  const table = [...doc.querySelectorAll('table')].find(table => visible(table) && header(table) === 'sl no|class name|course|faculty|absent dates');
  if (!table) return null;
  const absences = [];
  const seen = new Set();
  for (const row of [...table.rows].slice(1)) {
    if (!visible(row)) continue;
    const cells = [...row.cells];
    if (table.rows.length === 2 && cells.length === 1 && cells[0].colSpan === 5 && /^no (?:absence |attendance )?(?:records?|data)(?: found| available)?[.!]?$/i.test(text(cells[0]))) continue;
    if (cells.length !== 5) return null;
    const courseId = text(cells[1]);
    if (!courseId || seen.has(courseId)) return null;
    seen.add(courseId);
    const dates = [];
    const entries = cells[4].querySelector('table');
    if (entries) {
      if (header(entries) !== 'sl no|date|period') return null;
      for (const item of [...entries.rows].slice(1)) {
        if (!visible(item)) continue;
        const [_, dateCell, periodCell] = [...item.cells];
        if (!dateCell || !periodCell) return null;
        const date = text(dateCell);
        const period = text(periodCell);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d+(?:\s*[-–]\s*\d+)?$/.test(period)) return null;
        dates.push({ date, period });
      }
    } else if (text(cells[4]) && !/^(?:nil|none|-|no (?:absences|records)(?: found)?)$/i.test(text(cells[4]))) return null;
    absences.push({ courseId, dates });
  }
  return { success: true, selectedTermId: term, absences };
}