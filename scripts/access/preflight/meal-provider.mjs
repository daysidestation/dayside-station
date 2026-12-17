// Only the disposable test backend loads this external-provider boundary.
// No production client or access check is replaced. The isolated process
// cannot make an outbound connection, even for an unmatched request.
import { appendFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.env.NODE_ENV !== 'test' || !process.env.DAYSIDE_TEST_MEAL_PROVIDER) throw Error('Expected isolated meal fixture');
const file = process.env.DAYSIDE_TEST_MEAL_PROVIDER;
const expected = JSON.parse(readFileSync(file, 'utf8'));
const require = createRequire(new URL('../../../__backend/src/app.mjs', import.meta.url));
const { default: axios } = await import(pathToFileURL(join(dirname(require.resolve('axios/package.json')), 'index.js')));
axios.interceptors.request.use(config => {
  if (config.url === 'https://api.openai.com/v1/chat/completions' && config.method === 'post') {
    config.adapter = async request => {
      const body = JSON.parse(request.data);
      if (request.headers.get('Authorization') !== 'Bearer ' + expected.key
          || body.messages.at(-1)?.content !== expected.meal) throw Error('Unexpected meal request');
      appendFileSync(file + '.calls', '1');
      return { status: 200, headers: {}, config: request, data: {
        choices: [{ message: { role: 'assistant', content: expected.analysis } }],
        usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
      } };
    };
  }
  return config;
});
