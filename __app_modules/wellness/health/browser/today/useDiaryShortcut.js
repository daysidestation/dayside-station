import { useHotkey } from '@/lib/hooks/useHotkey.js';

export function useDiaryShortcut(matches, handle, options) {
  useHotkey(matches, event => {
    if (event.target?.closest?.('[role="slider"], [role="tablist"], [role="grid"], [role="dialog"], [role="combobox"], [role="textbox"]')
      || document.querySelector('[aria-modal="true"], [role="menu"]:not([hidden]), [role="listbox"]:not([hidden])')) return false;
    return handle(event);
  }, options);
}
