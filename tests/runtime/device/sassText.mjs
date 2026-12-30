import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { compile } from 'sass'
/** Lets esbuild bundle the pages' own styles, so that a runtime test's screenshots look like the page. */
export const sassPlugin = () => ({ name: 'sass', setup: b => b.onLoad({ filter: /\.scss$/ }, args => ({ contents: compile(args.path).css, loader: 'css' })) })
/** What Vite gives a page for `?raw` and `?url`: the file's text, or an address. No runtime test opens the address. */
export const viteQueries = () => ({ name: 'vite-queries', setup: b => {
  b.onLoad({ filter: /./, namespace: 'file' }, args => (args.suffix === '?raw' ? { contents: readFileSync(args.path, 'utf8'), loader: 'text' }
    : args.suffix === '?url' ? { contents: '/' + basename(args.path), loader: 'text' } : null))
} })
