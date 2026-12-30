import { localDateKey } from '@/lib/calendarDay.js';
import { exportBook as serialize } from '../../../portable/workbook.mjs';
export { blankEntry, books, importBook } from '../../../portable/workbook.mjs';

export function exportBook(moduleId, entries) {
  return serialize(moduleId, entries, localDateKey());
}
