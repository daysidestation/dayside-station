import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { IconChevronRight } from '@tabler/icons-react';
import { DomainIcon } from './catalogGroups.js';
import { treeKeyDown } from './treeKeys.js';
import { TREE } from './words.js';

const stored = name => {
  try { return JSON.parse(window.sessionStorage.getItem(name) ?? 'null'); } catch { return null; }
};
const store = (name, value) => {
  try { window.sessionStorage.setItem(name, JSON.stringify(value)); } catch { /* A private window keeps nothing; the tree still works. */ }
};

/**
 * Which rows are open, kept for the visit so that Back returns to the same
 * tree. While a filter is on, every match is open and what is closed by hand
 * is remembered only until the filter changes.
 */
export function useOpenRows(name, { filtering = false, filterKey = '', initial = null } = {}) {
  // A tree with no name keeps what is open only while it is on the page.
  const storeName = name ? `access.tree.open.${name}` : null;
  // Until somebody opens or closes a row, the tree stands as `initial` says: open far enough to read.
  const [kept, setOpen] = useState(() => { const was = storeName && stored(storeName); return Array.isArray(was) ? new Set(was) : null; });
  const first = useMemo(() => new Set(initial ?? []), [initial]);
  const open = kept ?? first;
  const [shut, setShut] = useState(() => new Set());
  useEffect(() => { setShut(new Set()); }, [filterKey]);
  const change = useCallback(next => { setOpen(next); if (storeName) store(storeName, [...next]); }, [storeName]);
  const isOpen = useCallback(key => (filtering ? !shut.has(key) : open.has(key)), [filtering, shut, open]);
  const toggle = useCallback(key => {
    const flip = from => { const next = new Set(from); if (next.has(key)) next.delete(key); else next.add(key); return next; };
    if (filtering) setShut(flip); else change(flip(open));
  }, [filtering, open, change]);
  // Opening adds to what is open: a tree that opens only its groups leaves the services under them as they were.
  const openAll = useCallback(keys => { if (filtering) setShut(new Set()); else change(new Set([...open, ...keys])); }, [filtering, open, change]);
  const closeAll = useCallback(keys => { if (filtering) setShut(new Set(keys)); else change(new Set()); }, [filtering, change]);
  return { isOpen, toggle, openAll, closeAll };
}

function RolePreview({ names }) {
  const examples = names.slice(0, 5);
  const remaining = names.length - examples.length;
  const parts = remaining ? [...examples, TREE.moreNames(remaining)] : examples;
  return <span className="access-tree__names">{parts.map((part, index) => <React.Fragment key={index}>
    {index > 0 && ' '}<span>{part}{index < parts.length - 1 && ','}</span>
  </React.Fragment>)}</span>;
}

/**
 * Nested rows for the role editor and household picker. A branch is a button
 * that opens it. The caller supplies its counts, leaf content and optional ticks.
 */
export function TreeRows({ nodes, depth = 0, under = '', rows }) {
  const { isOpen, toggle, branchCells, leafRow, lead, nameOf, rolePreview } = rows;
  return <ul className="access-tree__rows" onKeyDown={depth === 0 ? treeKeyDown : undefined}>{nodes.map(node => {
    const indent = { '--depth': depth };
    if (node.leaf) {
      return <li key={node.key} className="access-tree__row access-tree__row--leaf" style={indent}>{leafRow(node, under)}</li>;
    }
    const open = isOpen(node.key);
    const press = () => toggle(node.key);
    return <li key={node.key}>
      <div className={`access-tree__row${node.group ? ' access-tree__row--group' : ''}`} style={indent}>
        {lead?.(node)}
        <UnstyledButton className="access-tree__name" aria-expanded={open} aria-label={nameOf?.(node, open)} onClick={press}
          onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); press(); }
            if ((event.key === 'ArrowRight' && !open) || (event.key === 'ArrowLeft' && open)) {
              event.preventDefault();
              event.stopPropagation();
              press();
            }
          }}>
          <IconChevronRight className="access-tree__chevron" size={14} stroke={2} aria-hidden="true" />
          <span className={node.group ? 'access-tree__group-name' : 'access-tree__branch-name'}>{node.group && <DomainIcon id={node.key} />}{node.label}</span>
          {node.group && !open && node.names?.length > 0 && (rolePreview
            ? <RolePreview names={node.names} />
            : <span className="access-tree__names">{node.names.join(', ')}</span>)}
        </UnstyledButton>
        {branchCells(node)}
      </div>
      {open && <TreeRows nodes={node.children} depth={depth + 1} under={node.path ?? under} rows={rows} />}
    </li>;
  })}</ul>;
}

/** The two controls every tree has. They are text, not slabs. */
export function TreeControls({ summary, onOpenAll, onCloseAll, openLabel = TREE.expandAll }) {
  return <div className="access-tree__controls">
    <span className="access-tree__summary" role="status">{summary}</span>
    <UnstyledButton className="access-tree__control" onClick={onOpenAll}>{openLabel}</UnstyledButton>
    <UnstyledButton className="access-tree__control" onClick={onCloseAll}>{TREE.collapseAll}</UnstyledButton>
  </div>;
}
