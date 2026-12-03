// Arrow-key movement between the enabled buttons of a list (the notebook rail,
// the note list). Returns true when it moved focus, so the caller can stop the key.
export function moveFocus(container, key) {
  if (!container || (key !== 'ArrowDown' && key !== 'ArrowUp')) return false;
  const items = [...container.querySelectorAll('button:not(:disabled)')];
  if (!items.length) return false;
  const index = items.indexOf(document.activeElement);
  const next = index < 0 ? items[0]
    : items[key === 'ArrowDown' ? Math.min(index + 1, items.length - 1) : Math.max(index - 1, 0)];
  next.focus();
  return true;
}
