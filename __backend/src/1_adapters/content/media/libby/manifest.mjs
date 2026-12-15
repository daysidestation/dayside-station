export default {
  provider: 'libby',
  capability: 'media',
  displayName: 'Libby',
  mediaTypes: ['audio'],
  libraryTypes: ['audiobook'],
  adapter: () => import('./LibbyAdapter.mjs'),
  configSchema: {
    username: { type: 'string', required: true, description: 'Dayside Station user whose libby user auth supplies the JWT' },
  },
};
