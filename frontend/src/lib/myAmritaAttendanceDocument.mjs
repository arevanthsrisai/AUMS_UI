// Parse an inert document fragment; never rely on a live portal session.
export function readAttendanceDocument(doc, id = null) {
  const select = doc.querySelectorAll('select[name="academic_term_id"]');
  const table = doc.querySelectorAll('table#home_tab');
  if (select.length !== 1 || table.length !== 1) return { code: 'FORMAT' };
  const clean = (value) => value.replace(/\s+/g, ' ').trim();
  const terms = [...select[0].options].filter(o => /^\d{1,16}$/.test(o.value) && clean(o.textContent));
  const selected = terms.filter(o => o.hasAttribute('selected'));
  if (selected.length !== 1 || new Set(terms.map(o => o.value)).size !== terms.length) return { code: 'FORMAT' };
  const selectedTermId = selected[0].value;
  if (id && selectedTermId !== id) return { code: 'TERM_MISMATCH' };
  const rows = [...table[0].rows];
  const columns = [...(rows.shift()?.cells ?? [])].map(cell => clean(cell.textContent).toLowerCase());
  if (columns.join('|') !== 'sl no|class name|course|faculty|total|present|duty leave|absent|percentage|medical') return { code: 'FORMAT' };
  const lines = (cell) => {
    const copy = cell.cloneNode(true);
    for (const br of copy.querySelectorAll('br')) br.replaceWith('\n');
    return copy.textContent.split('\n').map(clean).filter(Boolean);
  };
  const count = (value) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
  const seen = new Set(), subjects = [];
  for (const row of rows) {
    const cells = [...row.cells];
    const values = cells.map(cell => clean(cell.textContent));
    if (rows.length === 1 && cells.length === 1 && cells[0].colSpan === 10 && /^no (?:attendance |class )?(?:records?|data)(?: found| available)?[.!]?$/i.test(values[0])) continue;
    if (cells.length !== 10) return { code: 'FORMAT' };
    const className = values[1];
    const [courseCode, ...name] = lines(cells[2]);
    if (!className || !courseCode || !name.length || seen.has(className)) return { code: 'FORMAT' };
    seen.add(className);
    const value = Number(values[8].replace(/%$/, ''));
    subjects.push({ courseId: className, className, courseCode, name: name.join(' '), faculty: lines(cells[3]),
      totalClasses: count(values[4]), attendedClasses: count(values[5]), dutyLeave: count(values[6]), absent: count(values[7]),
      attendance: /^\d+(?:\.\d+)?\s*%?$/.test(values[8]) && value <= 100 ? value : null,
      medicalLeave: count(values[9]) });
  }
  return { success: true, terms: terms.map(o => ({ id: o.value, name: clean(o.textContent) })), selectedTermId, subjects, updatedAt: null };
}
