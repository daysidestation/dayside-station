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

const exceptions = 'tools/scripts/registration/placeholder-debt.mjs';
export function readPlaceholderDebt(ctx: Context): string[] {
  const init = initializer(ctx, exceptions, 'PLACEHOLDER_DEBT');
  if (init.type !== 'NewExpression' || init.callee.type !== 'Identifier' || init.callee.name !== 'Set'
      || init.arguments.length !== 1 || init.arguments[0].type !== 'ArrayExpression')
    throw new Error(`Expected a literal set in ${exceptions}`);
  return init.arguments[0].elements.map(item => {
    if (item?.type !== 'StringLiteral') throw new Error(`Expected literal role identities in ${exceptions}`);
    return item.value;
  });
}
