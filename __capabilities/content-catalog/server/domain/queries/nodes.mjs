/**
 * What a query answers with. Every answer is a list of these, whoever asked:
 *
 *   Title { id, title, type, parentTitle, art, facts, own?, of?, part?, play? }
 *   Card  { id, role: opening | divider | closing, content, play? }
 *   Group { id, nodes, audio? }
 *
 * `facts`: what a content limit reads of a title, for the server alone.
 * `own`: its words are a list's own, such as a menu's name for it.
 * `of`, `part`: a timed piece of a recording, `{start, end, ...}` in its seconds.
 * `play`: what the player needs of it. A query carries it and never reads it; a title
 * without it is opened by its id.
 *
 * @module content-catalog/domain/queries/nodes
 */
export const CARD_ROLES = Object.freeze(['opening', 'divider', 'closing']);

const given = (words) => Object.fromEntries(Object.entries(words).filter(([, value]) => value !== undefined));

export function titleNode({ id, title = null, type = null, parentTitle = null, art, facts = {}, own, of, part, play }) {
  return { id, title, type, parentTitle, art, facts, ...given({ own, of, part, play }) };
}

export const cardNode = ({ id, role = 'opening', content, play }) => ({ id, role, content, ...given({ play }) });

export const groupNode = ({ id, nodes, audio }) => ({ id, nodes, ...given({ audio }) });

export const isGroup = (node) => Array.isArray(node?.nodes);
export const isCard = (node) => !isGroup(node) && typeof node?.role === 'string';
export const isTitle = (node) => !isGroup(node) && !isCard(node);

/** Titles and cards in the order they stand, out of their groups. */
export const flat = (nodes) => nodes.flatMap((node) => (isGroup(node) ? flat(node.nodes) : [node]));

export const titlesIn = (nodes) => flat(nodes).filter(isTitle);

/** The same with only the titles that `keep` keeps; groups and cards stay. */
export const withTitles = (nodes, keep) => nodes.flatMap((node) => {
  if (isGroup(node)) return [{ ...node, nodes: withTitles(node.nodes, keep) }];
  return isCard(node) || keep(node) ? [node] : [];
});
