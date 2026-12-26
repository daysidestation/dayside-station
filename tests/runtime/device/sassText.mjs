import { compile } from 'sass'
/** Lets esbuild bundle the pages' own styles, so that a runtime test's screenshots look like the page. */
export const sassPlugin = () => ({ name: 'sass', setup: b => b.onLoad({ filter: /\.scss$/ }, args => ({ contents: compile(args.path).css, loader: 'css' })) })
