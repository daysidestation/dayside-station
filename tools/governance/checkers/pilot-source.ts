import { parse } from '@babel/parser';
import type { Context } from '../types.ts';

// Inspect the source before Object.freeze or Set can collapse duplicate declarations.
export function statements(ctx: Context, path: string, source?: string) {
  try {
    return parse(source ?? ctx.read(path), {
      sourceFilename: path, sourceType: 'unambiguous',
      plugins: /\.[cm]?ts$/.test(path) ? ['typescript'] : /\.tsx$/.test(path) ? ['typescript', 'jsx'] : ['jsx'],
    }).program.body;
  } catch (error) {
    throw new Error(`Cannot inspect ${path}. ${(error as Error).message}`);
  }
}

export function initializer(ctx: Context, path: string, name: string) {
  for (const node of statements(ctx, path)) {
    if (node.type !== 'ExportNamedDeclaration' || node.declaration?.type !== 'VariableDeclaration') continue;
    for (const { id, init } of node.declaration.declarations)
      if (id.type === 'Identifier' && id.name === name && init) return init;
  }
  throw new Error(`Missing exported declaration ${name} in ${path}`);
}
