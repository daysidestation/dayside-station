/**
 * SheetLayout — pure geometry for printable interaction sheets.
 *
 * A "sheet" is a page of scannable marks (QR codes, barcodes, labels) that acts as a
 * physical input device. This module answers the only interesting question in that
 * pipeline: *where does each mark go?* Everything downstream — drawing the marks,
 * serving the PDF — merely follows the coordinates computed here.
 *
 * It is deliberately extracted as a pure function. PDF bytes are not stable across runs
 * (pdfkit stamps a fresh CreationDate and derives the trailer /ID from it), so a snapshot
 * of the output would assert nothing. Keeping the geometry here puts the part worth
 * testing somewhere a test can actually pin it down. Consequently this file imports
 * nothing and touches no clock, no randomness, and no I/O.
 *
 * Coordinates are PDF points with the origin at the TOP-LEFT and y growing downward,
 * matching what pdfkit's drawing calls expect.
 *
 * @module rendering/pdf/SheetLayout
 */

/** Vertical space reserved for a block title when the block declares one, in points. */
const DEFAULT_TITLE_HEIGHT_PT = 24;

/** Space between adjacent cells, both horizontally and vertically, in points. */
const DEFAULT_GAP_PT = 8;

/** Space between a section rule and the title beneath it, in points. */
const DEFAULT_DIVIDER_GAP_PT = 9;

function planRows(count, cols, itemLayout) {
  const rows = [];
  let row;
  for (let index = 0; index < count; index += 1) {
    const hint = itemLayout?.[index];
    if (!row || row.fullWidth || row.indices.length === cols || hint?.fullWidth || hint?.gapBeforePt > 0) {
      row = {
        indices: [], fullWidth: hint?.fullWidth === true, keepWithNext: hint?.keepWithNext === true,
        gapBeforePt: hint?.gapBeforePt ?? 0, keepTogether: hint?.keepTogether === true,
      };
      rows.push(row);
    }
    row.indices.push(index);
  }
  return rows;
}

function keepGroupsTogether(rows, start, count, maxRows, freshHeight, cellHeight, gap) {
  for (let offset = 0; offset < count; offset += 1) {
    const index = start + offset;
    if (!rows[index].keepTogether) continue;
    let next = index + 1;
    while (next < rows.length && !rows[next].fullWidth) next += 1;
    const size = next - index;
    if (offset + size > count && measureRows(rows, index, maxRows, freshHeight, cellHeight, gap) >= size) {
      return offset;
    }
  }
  return count;
}

function measureRows(rows, start, maxRows, available, height, gapPt) {
  let count = 0;
  let needed = 0;
  while (start + count < rows.length && count < maxRows) {
    const lead = count ? gapPt + rows[start + count].gapBeforePt : 0;
    if (needed + lead + height > available) break;
    needed += lead + height;
    count += 1;
  }
  return count;
}

/**
 * Compute cell and title placements for a sheet.
 *
 * @param {object} spec
 * @param {{widthPt:number, heightPt:number, marginPt:number}} spec.page
 * @param {Array<{id:string, title?:string, cols:number, rows:number, count:number, gapPt?:number, titleHeightPt?:number, startNewPage?:boolean}>} spec.blocks
 * @returns {{pages:number, cells:Array<{page:number, block:string, index:number, x:number, y:number, w:number, h:number}>, titles:Array<{page:number, block:string, text:string, x:number, y:number, continued:boolean}>, underfull:Array<{block:string, capacity:number, items:number}>}}
 */
export function layout({ page, blocks }) {
  const contentW = page.widthPt - 2 * page.marginPt;
  const cells = [];
  const titles = [];
  const underfull = [];
  // Horizontal rules separating major sections. Emitted as placements rather than
  // drawn by the emitter off a title's coordinates, because a rule is geometry and
  // geometry is this module's job — and because the rule has to be positioned
  // BEFORE the title reserves its band, not inferred backwards from where the text
  // ended up.
  const rules = [];

  // Bottom of the printable area — the line nothing may cross.
  const bottom = page.heightPt - page.marginPt;

  // Vertical pen position. Blocks stack down the page, so each one starts where the
  // previous left off rather than at a position derived from its own index.
  let cursorY = page.marginPt;
  let pageIdx = 0;

  for (const block of blocks) {
    if (block.startNewPage && block.count > 0 && cursorY > page.marginPt) {
      pageIdx += 1;
      cursorY = page.marginPt;
    }
    const gap = block.gapPt ?? DEFAULT_GAP_PT;
    // Cells are square: the width follows from the column count, and the height copies it.
    // Columns alone cannot express "3 across, but small". Without a cap, cell
    // size is purely page-width / cols, so a 3-column block always eats a third
    // of the page each and a sheet of four such blocks runs to four pages of
    // mostly whitespace. Capping the width lets a block keep the grid shape the
    // content wants while spending only the room it needs. Horizontal placement of
    // the resulting narrower grid is then the block's own choice (`align`).
    const naturalW = (contentW - (block.cols - 1) * gap) / block.cols;
    const cellW = block.maxCellWPt ? Math.min(naturalW, block.maxCellWPt) : naturalW;

    // Centre on the FULL row width (cols), not on how many items a given row got.
    // Centring each row independently would make a short final row float between
    // the columns above it, which reads as misalignment rather than as centring.
    // `justify` spends the row's leftover width on the GAPS instead of on a margin,
    // so a smaller mark ends up further from its neighbours. On a sheet read by a
    // hand scanner that is a functional property, not a cosmetic one: the failure
    // being designed against is catching the code next to the one you aimed at.
    // Vertical spacing stays `gapPt` — only the horizontal axis is redistributed,
    // because only the horizontal axis has slack to redistribute.
    const colGap = block.align === 'justify' && block.cols > 1
      ? Math.max(gap, (contentW - block.cols * cellW) / (block.cols - 1))
      : gap;

    const rowW = block.cols * cellW + (block.cols - 1) * colGap;
    const originX = block.align === 'center'
      ? page.marginPt + Math.max(0, (contentW - rowW) / 2)
      : page.marginPt;
    // `aspect` is the mark's width/height. Square is only right for a bare glyph:
    // a framed QR with a label strip measures ~0.73 w/h, and that ratio DRIFTS with
    // size (0.726 at a 108pt module, 0.677 at 64pt) because the frame and label
    // chrome are absolute rather than proportional. Forcing square cells would
    // letterbox every mark on the sheet, so the block declares the shape it needs
    // and the emitter scales to fit inside it.
    const cellH = cellW / (block.aspect || 1);
    // An untitled block reserves no headroom at all — the caller opted out of the label,
    // not merely out of the text, so the cells move up to fill the space.
    const titleH = block.title ? (block.titleHeightPt ?? DEFAULT_TITLE_HEIGHT_PT) : 0;

    // `cols` is fixed but `rows` is only a per-page maximum: config declares the shape,
    // the data decides how many marks there actually are. A short block prints one
    // partial row and stops — it is never padded and never an error. It IS worth
    // reporting, though: a fridge sheet with four of twenty-five container slots filled
    // is usually a sign the caller's data went missing, so the caller gets told.
    const capacity = block.cols * block.rows;
    if (block.count < capacity) {
      underfull.push({ block: block.id, capacity, items: block.count });
    }

    const rows = planRows(block.count, block.cols, block.itemLayout);
    let placed = 0;
    let continued = false;

    while (placed < rows.length) {
      const available = bottom - cursorY - titleH;
      let rowsHere = measureRows(rows, placed, block.rows, available, cellH, gap);
      if (block.itemLayout) {
        rowsHere = keepGroupsTogether(rows, placed, rowsHere, block.rows, bottom - page.marginPt - titleH, cellH, gap);
      }
      if (rowsHere && placed + rowsHere < rows.length && rows[placed + rowsHere - 1].keepWithNext) {
        if (rowsHere > 1 || cursorY > page.marginPt) rowsHere -= 1;
        else if (measureRows(rows, placed, 2, available, cellH, gap) === 2) rowsHere = 2;
      }
      if (!rowsHere) {
        // Even the first row will not fit. Retry once at the top of the next
        // page, then place an oversized row rather than hanging.
        if (cursorY > page.marginPt) {
          pageIdx += 1;
          cursorY = page.marginPt;
          continue;
        }
        rowsHere = 1;
      }

      // A rule spans the full content width, not the (possibly narrower) grid: it
      // separates SECTIONS of the page, so it should read as a page-level division
      // rather than as decoration attached to one block's columns.
      if (block.divider) {
        rules.push({ page: pageIdx, x: page.marginPt, y: cursorY, w: contentW });
        cursorY += block.dividerGapPt ?? DEFAULT_DIVIDER_GAP_PT;
      }

      if (block.title) {
        // The title repeats on every page the block spans. `continued` lets the emitter
        // mark the repeats (e.g. "Containers (cont.)") so a reader picking up page two
        // knows they are mid-block rather than looking at a second block of the same name.
        titles.push({
          page: pageIdx,
          block: block.id,
          text: block.title,
          // Follows the grid's origin, not the page margin, so a centred block's
          // heading sits over its own columns instead of drifting to the left.
          x: originX,
          y: cursorY,
          continued,
        });
        cursorY += titleH;
      }

      for (let row = 0; row < rowsHere; row += 1) {
        const { indices, fullWidth, gapBeforePt } = rows[placed + row];
        if (row) cursorY += gapBeforePt;
        for (const [col, index] of indices.entries()) {
          cells.push({
            page: pageIdx,
            block: block.id,
            index,
            x: fullWidth ? page.marginPt : originX + col * (cellW + colGap),
            y: cursorY,
            w: fullWidth ? contentW : cellW,
            h: cellH,
          });
        }
        cursorY += cellH + gap;
      }

      placed += rowsHere;
      continued = true;

      if (placed < rows.length) {
        pageIdx += 1;
        cursorY = page.marginPt;
      }
    }
  }

  return { pages: pageIdx + 1, cells, titles, rules, underfull };
}
