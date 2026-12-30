import { useEffect } from 'react';

/**
 * What this page has open, for a teacher on the line: the place in the app, the open page of a score, and the drill on top
 * of it. Outside React, because the cursor moves with every note and only a call listens.
 */
const open = { screen: null, page: null, drill: null };
const listeners = new Set();
let shown = null;

function put(kind, view) {
  if (!view && !open[kind]) return;
  open[kind] = view;
  // A drill stands on the open score and takes its name and step.
  shown = open.drill ? { ...open.page, ...open.drill, title: open.page?.title ?? open.drill.title } : open.page ?? open.screen;
  listeners.forEach(tell => tell());
}
export const studentView = {
  subscribe(tell) { listeners.add(tell); return () => listeners.delete(tell); },
  getSnapshot: () => shown,
};

/** While mounted, this is what `kind` shows. `musicXml` is the document its bars are counted in. */
export function useStudentView(kind, view, musicXml = null) {
  const key = view ? JSON.stringify(view) : null;
  useEffect(() => { put(kind, key ? { ...JSON.parse(key), kind, musicXml } : null); }, [kind, key, musicXml]);
  useEffect(() => () => put(kind, null), [kind]);
}
