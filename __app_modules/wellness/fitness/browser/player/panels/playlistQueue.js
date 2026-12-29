export function playlistQueue(id) {
  return { contentId: id ? 'plex:' + id : null, plex: id, shuffle: true };
}
