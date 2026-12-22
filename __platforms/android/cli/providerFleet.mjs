// A command receives only the requested device. The host retains the private fleet.
export async function targetFor(id, { credentialsFor, recoveryFor, hostFor }) {
  const token = await credentialsFor(id);
  const recoveryToken = await recoveryFor?.(id);
  return { [id]: { host: await hostFor(id), ...(recoveryToken ? { controlToken: token, recoveryToken } : { token }) } };
}
