/** The gathering service as a request from home calls it. The routes pass `from` with every call, and so does this. */
export function gatheringAsHome(service) {
  const from = 'home';
  const named = ['openActivity', 'pauseActivity', 'resumeActivity', 'closeActivity', 'takePart', 'act', 'seen', 'end', 'join'];
  return {
    start: asked => service.start({ ...asked, from }),
    viewFor: (id, visit) => service.viewFor(id, visit, { from }),
    ...Object.fromEntries(named.map(name => [name, (id, asked) => service[name](id, { ...asked, from })])),
    ...Object.fromEntries(['listOpen', 'sweep', 'restore'].map(name => [name, () => service[name]()])),
  };
}
