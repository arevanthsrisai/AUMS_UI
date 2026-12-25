/**
 * Server-side parser for MyAmrita recorded absences page.
 * Runs on HTML fetched via Playwright (cheerio, no DOM APIs).
 * Returns course sections with absence dates/periods. Missing dates do not
 * imply presence — they simply are not recorded as absences.
 */

import { load } from 'cheerio';

const clean = (value) => value.replace(/\s+/g, ' ').trim();

// Only direct rows of a table — nested date tables inside the "Absent Dates"
// cell must not be mistaken for course sections. Browsers insert <tbody>.
function directRows($, tableEl) {
  const rows = [];
  $(tableEl).children().each((_, child) => {
    const tag = child.tagName?.toLowerCase();
    if (tag === 'tr') {
      rows.push($(child));
    } else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
      $(child).children('tr').each((__, row) => rows.push($(row)));
    }
  });
  return rows;
}

function rowText($, row) {
  return row.children('td, th').toArray().map((c) => clean($(c).text()).toLowerCase());
}

export function parseMyAmritaAbsences(html, selectedTermId) {
  const $ = load(html);

  const select = $('select[name="academic_term_id"]');
  const selectedOption = select.find('option[selected]').first();
  const actualTerm = selectedOption.attr('value');
  if (!selectedOption.length || !actualTerm || (selectedTermId !== undefined && actualTerm !== selectedTermId)) {
    const err = new Error('MyAmrita absence report term mismatch.');
    err.code = 'MYAMRITA_ABSENCES_TERM_MISMATCH';
    throw err;
  }

  let absenceTable = null;
  $('table').each((_, tableEl) => {
    if (absenceTable) return;
    const rows = directRows($, tableEl);
    if (!rows.length) return;
    if (rowText($, rows[0]).join('|') === 'sl no|class name|course|faculty|absent dates') {
      absenceTable = tableEl;
    }
  });

  if (!absenceTable) {
    const err = new Error('MyAmrita returned an unrecognized absences page.');
    err.code = 'MYAMRITA_ABSENCES_FORMAT';
    throw err;
  }

  const absences = [];
  const seen = new Set();
  const rows = directRows($, absenceTable);

  for (const row of rows.slice(1)) {
    const cells = row.children('td, th').toArray();

    // "No records" row
    if (cells.length === 1 && $(cells[0]).attr('colspan') === '5' && /^no (?:absence |attendance )?(?:records?|data)(?: found| available)?[.!]?$/i.test(clean($(cells[0]).text()))) {
      continue;
    }

    if (cells.length !== 5) {
      const err = new Error('MyAmrita absence row has unexpected structure.');
      err.code = 'MYAMRITA_ABSENCES_FORMAT';
      throw err;
    }

    const courseId = clean($(cells[1]).text());
    if (!courseId || seen.has(courseId)) {
      const err = new Error('MyAmrita absence row has duplicate or missing course.');
      err.code = 'MYAMRITA_ABSENCES_FORMAT';
      throw err;
    }
    seen.add(courseId);

    const dates = [];
    const entries = $(cells[4]).find('table').first();
    if (entries.length) {
      const entryRows = directRows($, entries);
      if (!entryRows.length || rowText($, entryRows[0]).join('|') !== 'sl no|date|period') {
        const err = new Error('MyAmrita absence date table has unexpected structure.');
        err.code = 'MYAMRITA_ABSENCES_FORMAT';
        throw err;
      }
      for (const entryRow of entryRows.slice(1)) {
        const entryCells = entryRow.children('td, th').toArray();
        if (!entryCells[1] || !entryCells[2]) {
          const err = new Error('MyAmrita absence date row is incomplete.');
          err.code = 'MYAMRITA_ABSENCES_FORMAT';
          throw err;
        }
        const date = clean($(entryCells[1]).text());
        const period = clean($(entryCells[2]).text());
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
          const err = new Error('MyAmrita absence date is invalid.');
          err.code = 'MYAMRITA_ABSENCES_FORMAT';
          throw err;
        }
        if (!/^\d+(?:\s*[-–]\s*\d+)?$/.test(period)) {
          const err = new Error('MyAmrita absence period is invalid.');
          err.code = 'MYAMRITA_ABSENCES_FORMAT';
          throw err;
        }
        dates.push({ date, period });
      }
    } else {
      const cellText = clean($(cells[4]).text());
      if (cellText && !/^(?:nil|none|-|no (?:absences|records)(?: found)?)$/i.test(cellText)) {
        const err = new Error('MyAmrita absence cell has unrecognized content.');
        err.code = 'MYAMRITA_ABSENCES_FORMAT';
        throw err;
      }
    }

    absences.push({ courseId, dates });
  }

  return { selectedTermId: actualTerm, absences };
}
