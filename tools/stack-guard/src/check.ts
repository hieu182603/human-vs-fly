/**
 * Locked tech stack check (docs/TECH_STACK.md, docs/adr/0005-locked-stack.md).
 * Pure function so it can be unit-tested; cli.ts reads the files.
 */
export interface StackEntry {
  readonly version: string;
  readonly status: 'installed' | 'planned';
  /** Package names (from package.json "name") allowed to depend on it. */
  readonly allowedIn: readonly string[];
  readonly use: string;
}

export interface ActionEntry {
  readonly tag: string;
  /** Full 40-char commit SHA the workflow must pin. */
  readonly sha: string;
}

export interface Stack {
  readonly runtime: { readonly node: string; readonly pnpm: string };
  readonly npm: Readonly<Record<string, StackEntry>>;
  readonly githubActions: Readonly<Record<string, ActionEntry>>;
  /** Allowed @hvf/* dependencies for every workspace package. */
  readonly layers: Readonly<Record<string, readonly string[]>>;
}

export interface Manifest {
  readonly path: string;
  readonly json: {
    readonly name?: string;
    readonly packageManager?: string;
    readonly engines?: Readonly<Record<string, string>>;
    readonly dependencies?: Readonly<Record<string, string>>;
    readonly devDependencies?: Readonly<Record<string, string>>;
    readonly peerDependencies?: Readonly<Record<string, string>>;
    readonly optionalDependencies?: Readonly<Record<string, string>>;
  };
}

export interface Workflow {
  readonly path: string;
  readonly text: string;
}

export interface StackInput {
  readonly stack: Stack;
  readonly manifests: readonly Manifest[];
  readonly workflows: readonly Workflow[];
  readonly nvmrc: string;
  readonly techStackDoc: string;
}

const INTERNAL = '@hvf/';
const DEP_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

export function checkStack(input: StackInput): string[] {
  const { stack } = input;
  const errors: string[] = [];

  if (input.nvmrc.trim() !== stack.runtime.node) {
    errors.push(`.nvmrc is ${input.nvmrc.trim()}, locked Node is ${stack.runtime.node}`);
  }

  for (const m of input.manifests) {
    const name = m.json.name ?? m.path;
    if (
      m.json.packageManager !== undefined &&
      m.json.packageManager !== `pnpm@${stack.runtime.pnpm}`
    ) {
      errors.push(`${m.path}: packageManager must be pnpm@${stack.runtime.pnpm}`);
    }
    if (m.json.engines?.['node'] !== undefined && m.json.engines['node'] !== stack.runtime.node) {
      errors.push(`${m.path}: engines.node must be ${stack.runtime.node}`);
    }
    if (name.startsWith(INTERNAL) && !(name in stack.layers)) {
      errors.push(`${m.path}: package ${name} has no entry in tech-stack.json "layers"`);
    }
    for (const field of DEP_FIELDS) {
      for (const [dep, range] of Object.entries(m.json[field] ?? {})) {
        if (dep.startsWith(INTERNAL)) {
          if (range !== 'workspace:*') errors.push(`${m.path}: ${dep} must use "workspace:*"`);
          const allowed = stack.layers[name];
          if (allowed && !allowed.includes(dep)) {
            errors.push(`${m.path}: ${name} may not depend on ${dep} (layer rule)`);
          }
          continue;
        }
        const entry = stack.npm[dep];
        if (!entry) {
          errors.push(
            `${m.path}: ${dep} is not in the locked stack. Ask before adding it (docs/TECH_STACK.md).`,
          );
          continue;
        }
        if (range !== entry.version) {
          errors.push(`${m.path}: ${dep}@${range} must be pinned exactly to ${entry.version}`);
        }
        if (!entry.allowedIn.includes(name)) {
          errors.push(`${m.path}: ${dep} is only allowed in ${entry.allowedIn.join(', ')}`);
        }
      }
    }
  }

  for (const w of input.workflows) {
    for (const match of w.text.matchAll(/^\s*-?\s*uses:\s*([^\s#]+)/gm)) {
      const ref = match[1] as string;
      const at = ref.lastIndexOf('@');
      const action = at > 0 ? ref.slice(0, at) : ref;
      const pin = at > 0 ? ref.slice(at + 1) : '';
      const entry = stack.githubActions[action];
      if (!entry) errors.push(`${w.path}: action ${action} is not in the locked stack`);
      else if (pin !== entry.sha)
        errors.push(`${w.path}: ${action} must be pinned to ${entry.sha} (${entry.tag})`);
    }
  }

  const names = [...Object.keys(stack.npm), ...Object.keys(stack.githubActions)];
  for (const n of names) {
    if (!input.techStackDoc.includes(n)) errors.push(`docs/TECH_STACK.md does not mention ${n}`);
  }
  for (const [n, e] of Object.entries(stack.npm)) {
    if (!input.techStackDoc.includes(e.version))
      errors.push(`docs/TECH_STACK.md does not show ${n} version ${e.version}`);
  }
  return errors;
}
