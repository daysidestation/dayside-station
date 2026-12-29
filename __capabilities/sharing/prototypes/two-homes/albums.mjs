/**
 * The album owner's operations. An answer is built from named fields at every level, because a grant's
 * field list reaches only the top one. Photo bytes leave only through albums.photo, which has its own grant.
 */
const view = ({ title, photos }) => ({ title, photos: photos.map(({ id, caption }) => ({ id, caption })) });

/** `read()` returns the household's albums by ID. */
export const albumOperations = read => ({
  'albums.view': { run: async ({ resource }) => { const album = read()[resource]; return album ? view(album) : null; } },
  'albums.photo': { run: async ({ resource, input }) => {
    const photo = read()[resource]?.photos.find(row => row.id === input?.id);
    if (!photo) throw Object.assign(new Error('forbidden'), { code: 'forbidden' });
    return { png: photo.png };
  } },
});
