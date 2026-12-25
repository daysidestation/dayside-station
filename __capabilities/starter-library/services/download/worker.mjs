/** The Cloudflare entry. It may export nothing but handlers. */
import { createDownloads } from './Downloads.mjs';

const answer = createDownloads();
export default { fetch: (request, env) => answer(request, env) };
