// Runs only in the official profile document. Return an explicit academic and
// contact allowlist, not page HTML, government identifiers, or relatives' data.
export async function readProfile() {
  if (location.origin !== 'https://students.amrita.edu' || location.pathname !== '/client/profile') return null;
  const clean = (value) => value.replace(/\s+/g, ' ').trim();
  const tables = [...document.querySelectorAll('table')];
  const extract = (table, schema) => {
    const out = {};
    for (const row of table.rows) {
      const cells = [...row.cells];
      for (let index = 0; index + 1 < cells.length; index += 2) {
        const label = clean(cells[index].textContent).replace(/:$/, '').toLowerCase();
        const key = schema.get(label);
        const value = clean(cells[index + 1].textContent);
        if (key && value && value.length <= 250 && !out[key]) out[key] = value;
      }
    }
    return out;
  };
  const academic = new Map(Object.entries({ name: 'name', 'roll number': 'rollNumber', program: 'programme',
    specialization: 'specialization', batch: 'batch', campus: 'campus', school: 'school', allotment: 'allotment',
    'application no': 'applicationNumber', 'mobile number': 'phone', email: 'email' }));
  const identity = tables.slice(0, 12).map(table => ({ table, profile: extract(table, academic) })).find(({ profile }) =>
    profile.name && profile.rollNumber && profile.programme && profile.campus);
  if (!identity) return null;
  const { profile } = identity;
  const src = identity.table.parentElement?.parentElement?.querySelector('img')?.getAttribute('src');
  // Do not relay an upstream URL (which could contain a token) to the app.
  // Only a small JPEG/PNG/WebP image from the confirmed portal origin is allowed.
  if (src) {
    try {
      const url = new URL(src, location.href);
      if (url.origin === location.origin && !url.username && !url.password) {
        const response = await fetch(url, { redirect: 'error', credentials: 'same-origin', signal: AbortSignal.timeout(3000) });
        const mime = response.headers.get('content-type')?.split(';')[0].toLowerCase();
        if (response.ok && ['image/jpeg', 'image/png', 'image/webp'].includes(mime) && response.body) {
          const reader = response.body.getReader();
          let bytes = 0;
          const chunks = [];
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > 256_000) { await reader.cancel(); break; }
            chunks.push(value);
          }
          if (bytes && bytes <= 256_000) profile.photo = await new Promise((resolve, reject) => {
            const file = new FileReader();
            file.onload = () => resolve(file.result);
            file.onerror = reject;
            file.readAsDataURL(new Blob(chunks, { type: mime }));
          });
        }
      }
    } catch { /* Photo is optional; fields are independent. */ }
  }
  return { success: true, profile };
}