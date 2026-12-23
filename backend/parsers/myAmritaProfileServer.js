/**
 * Server-side parser for MyAmrita academic profile page.
 * Runs on HTML fetched via Playwright (cheerio, no DOM APIs).
 * Returns an explicit academic allowlist — no government IDs, relatives,
 * or raw page HTML. Photo is excluded (server-side fetch of upstream image
 * URLs is not performed here).
 */

import { load } from 'cheerio';

const clean = (value) => value.replace(/\s+/g, ' ').trim();

export function parseMyAmritaProfile(html) {
  const $ = load(html);

  const tables = $('table');
  const academicSchema = new Map([
    ['name', 'name'],
    ['roll number', 'rollNumber'],
    ['program', 'programme'],
    ['programme', 'programme'],
    ['specialization', 'specialization'],
    ['batch', 'batch'],
    ['campus', 'campus'],
    ['school', 'school'],
    ['allotment', 'allotment'],
    ['application no', 'applicationNumber'],
    ['mobile number', 'phone'],
    ['email', 'email'],
  ]);

  let profile = null;

  tables.each((_, tableEl) => {
    if (profile) return;
    const out = {};
    const rows = $(tableEl).find('tr');
    rows.each((_, rowEl) => {
      const cells = $(rowEl).children('td, th').toArray();
      for (let i = 0; i + 1 < cells.length; i += 2) {
        const label = clean($(cells[i]).text()).replace(/:$/, '').toLowerCase();
        const key = academicSchema.get(label);
        const value = clean($(cells[i + 1]).text());
        if (key && value && value.length <= 250 && !out[key]) {
          out[key] = value;
        }
      }
    });

    // A valid identity table must have name, roll number, programme, campus.
    if (out.name && out.rollNumber && out.programme && out.campus) {
      profile = out;
    }
  });

  if (!profile) {
    const err = new Error('MyAmrita returned an unrecognized profile page.');
    err.code = 'MYAMRITA_PROFILE_FORMAT';
    throw err;
  }

  return { profile };
}
