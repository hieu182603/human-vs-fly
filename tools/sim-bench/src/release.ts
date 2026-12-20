import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** One failed MVP-REL-01 rule. */
export interface ReleaseIssue {
  readonly rule: string;
  readonly message: string;
}

function listFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full, base));
    else
      out.push(
        full
          .slice(base.length + 1)
          .split('\\')
          .join('/'),
      );
  }
  return out;
}

/**
 * MVP-REL-01, the part a script can prove on the static build folder: one folder with index.html at
 * its root, a title, a description and a share image, no absolute asset paths (the itch.io embed
 * serves from a sub-path), no COOP/COEP header files and no SharedArrayBuffer use. Playing a whole
 * match in the itch.io embed, on Chrome and on a phone, is NOT covered and stays a manual checklist.
 */
export function checkRelease(dir: string): ReleaseIssue[] {
  const issues: ReleaseIssue[] = [];
  const add = (rule: string, message: string): void => void issues.push({ rule, message });
  const indexPath = join(dir, 'index.html');
  if (!existsSync(indexPath)) {
    add(
      'single-folder',
      `${indexPath} not found: the build must be one folder with index.html at the root`,
    );
    return issues;
  }
  const html = readFileSync(indexPath, 'utf8');
  const files = listFiles(dir);

  if (!/<title>\s*\S[^<]*<\/title>/i.test(html))
    add('title', 'index.html has no non-empty <title>');
  if (!/<meta[^>]+name=["']description["'][^>]+content=["'][^"']+["']/i.test(html))
    add('description', 'index.html has no <meta name="description" content="...">');
  if (!/<meta[^>]+property=["']og:image["'][^>]+content=["'][^"']+["']/i.test(html))
    add('share-image', 'index.html has no <meta property="og:image" content="...">');
  for (const m of html.matchAll(/(?:src|href)=["'](\/[^"'/][^"']*)["']/g))
    add(
      'relative-paths',
      `absolute asset path ${m[1]} in index.html breaks sub-path hosting (use base './')`,
    );
  for (const f of files) {
    if (/(^|\/)_headers$|(^|\/)\.htaccess$|(^|\/)vercel\.json$/.test(f))
      add('no-coop-coep', `${f}: a header file means the build may depend on COOP/COEP`);
    if (!/\.(js|mjs|html)$/.test(f)) continue;
    const text = readFileSync(join(dir, f), 'utf8');
    if (/new\s+SharedArrayBuffer\s*\(/.test(text))
      add('no-coop-coep', `${f}: constructs a SharedArrayBuffer, which needs COOP/COEP headers`);
    if (/Cross-Origin-(Opener|Embedder)-Policy/i.test(text))
      add('no-coop-coep', `${f}: mentions a COOP/COEP header`);
  }
  return issues;
}
