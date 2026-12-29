import { ACCESS_API } from './accessLinks.js';

export const treePath = params => ACCESS_API + '/operation-tree?' +
  new URLSearchParams(Object.entries(params).filter(([, value]) => value != null && value !== '')).toString();
