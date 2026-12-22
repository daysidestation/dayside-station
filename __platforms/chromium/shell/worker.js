/** The selected features, in the resolver's order. The rest of the shell never names one. */
exports.featureList = paths => Buffer.from(
  paths.map((path, i) => `import f${i} from './${path}';\n`).join('')
  + `export const features = [${paths.map((_, i) => 'f' + i).join(', ')}];\n`)
