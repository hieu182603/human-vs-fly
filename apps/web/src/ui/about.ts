/**
 * Credits for the About screen (MVP-FLOW-02): the rows of the asset table in assets/LICENSES.md,
 * parsed from the file text so the screen lists every asset in it and nothing else.
 */
export interface LicenseRow {
  readonly asset: string;
  readonly path: string;
  readonly source: string;
  readonly license: string;
}

export function parseLicenses(markdown: string): LicenseRow[] {
  const rows: LicenseRow[] = [];
  let header = true;
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((c) => c.trim());
    if (header) {
      header = false; // the column names
      continue;
    }
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue; // the --- line
    const [asset = '', path = '', source = '', license = ''] = cells;
    // A row with only a name and nothing else is the "no assets yet" placeholder.
    if (asset === '' || (path === '' && source === '' && license === '')) continue;
    rows.push({ asset, path, source, license });
  }
  return rows;
}
