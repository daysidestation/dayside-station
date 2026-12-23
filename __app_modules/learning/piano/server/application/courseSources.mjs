/**
 * Which library a course comes from. A bare id, or `plex:<id>`, is a Plex show;
 * `files:<path>` is a folder in the household's own media.
 */
export const isLocalCourseId = (id) => /^files:/i.test(String(id ?? ''));

/** The one spelling of a course id: a bare id means Plex. */
export const courseKey = (id) => (isLocalCourseId(id) ? String(id) : `plex:${String(id ?? '').replace(/^plex:/, '')}`);

/**
 * One playable service and one course directory over both libraries, so the
 * course use cases never ask where a course lives. Plex ids go to the Plex
 * services untouched.
 */
export function createCourseSources({ playables = null, directory = null, local }) {
  return {
    playables: {
      getPlayableEpisodes: (id) => {
        if (isLocalCourseId(id)) return local.getPlayableEpisodes(id);
        if (!playables) return Promise.reject(new Error('Plex courses are not set up'));
        return playables.getPlayableEpisodes(id);
      },
    },
    directory: {
      children: async (id) => (isLocalCourseId(id) ? local.children(id) : (directory?.children(id) ?? [])),
      metadata: async (id) => (isLocalCourseId(id) ? local.metadata(id) : (directory?.metadata?.(id) ?? null)),
    },
  };
}
