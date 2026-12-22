/**
 * Startup check for Review. A sign-in names an account by its profile's
 * username field, and Life keys a person's files by the profile's directory
 * name. Review treats the two as one value, so they must be equal for every
 * profile. An absent or empty username field counts as equal, because sign-in
 * then falls back to the directory name.
 *
 * The result names directories only. It carries nothing read from a profile.
 *
 * @param {Iterable<[string, Object]>|null} profiles directory name to profile
 * @returns {{ ok: boolean, count: number, directories: string[] }}
 */
export function checkProfileIdentity(profiles) {
  const directories = [];
  for (const [directory, profile] of profiles ?? []) {
    if (profile?.username && profile.username !== directory) directories.push(directory);
  }
  directories.sort();
  return { ok: directories.length === 0, count: directories.length, directories };
}
