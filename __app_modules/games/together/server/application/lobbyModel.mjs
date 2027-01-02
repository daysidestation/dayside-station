/**
 * What a screen's lobby for one title lists, in order:
 * who is waiting for it now, each other screen it may invite, and the computer.
 *
 * @param {{ title: string, screenId: string, invitations: Object[], screens: { list(): {id,name}[], reach(id): Promise<{ok:boolean, why?:string}> } }} args
 */
export async function lobbyFor({ title, screenId, invitations, screens }) {
  const waiting = invitations.filter((inv) => inv.state === 'waiting' && inv.title === title && inv.to?.screenId === screenId);
  const others = screens.list().filter(({ id }) => id !== screenId);
  const invite = await Promise.all(others.map(async ({ id, name }) => {
    const reach = await screens.reach(id);
    if (reach?.ok) return { screenId: id, name, available: true };
    const the = `The ${name.toLowerCase()}`;
    return { screenId: id, name, available: false, because: reach?.why === 'off' ? `${the} is off` : `${the} can't be reached` };
  }));
  return { waiting, invite, computer: true };
}

export default lobbyFor;
