import { createContext, useContext } from 'react';
import { ACCESS_API } from './accessLinks.js';
import { useBuiltInGives } from './builtInGives.js';
import { useAccessRead } from './useAccessModel.js';
import { LOG_NAME } from './words.js';

// The frame owns a single outline while the side list is visible. A filter
// changes the API request, so that list reads its own matches. Nothing is
// kept across visits and every read still shares the refusal and save rules.
export const TreeOutline = createContext(null);
export const treePath = params => ACCESS_API + '/operation-tree?' +
  new URLSearchParams(Object.entries(params).filter(([, value]) => value != null && value !== '')).toString();

export function useTreeOutline(kind, channel, query = '') {
  const shared = useContext(TreeOutline);
  const permissions = kind === 'permission';
  const path = !kind ? null : permissions ? ACCESS_API + '/permission-tree' : treePath({ channel, query });
  const same = path && shared?.path === path;
  const own = useAccessRead(same ? null : path, permissions ? LOG_NAME.permissions : 'operations');
  // Only a permission outline uses the built-in roles. Its summary and
  // branches need the exact same counts and the same fallback on a refusal.
  const given = useBuiltInGives(own.data, permissions && !same);
  return same ? shared : { ...own, path, given };
}
