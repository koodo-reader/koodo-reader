/**
 * 窗口化渲染用的纯函数。列表按 `columns` 列换行：行距实测后按行号记下来，
 * 还没量到的行用平均行距估算。
 */

/** 每行顶部偏移，长度 totalRows + 1（最后一项即内容总高度） */
export function buildRowOffsets(
  totalRows: number,
  pitches: (number | undefined)[],
  averagePitch: number,
  firstRowTop = 0
): number[] {
  const offsets: number[] = [firstRowTop];
  for (let row = 0; row < totalRows; row++) {
    offsets.push(offsets[row] + (pitches[row] || averagePitch));
  }
  return offsets;
}

/** 最后一个顶部偏移 <= y 的行号 */
export function findRowAtOffset(offsets: number[], y: number): number {
  let low = 0;
  let high = Math.max(0, offsets.length - 2);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (offsets[mid] <= y) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low;
}

/** 需要渲染的行范围（endRow 不含），可见行上下各多留 bufferRows 行 */
export function getVisibleRowRange(
  offsets: number[],
  scrollTop: number,
  viewportHeight: number,
  bufferRows: number
): { startRow: number; endRow: number } {
  const totalRows = Math.max(0, offsets.length - 1);
  if (totalRows === 0) {
    return { startRow: 0, endRow: 0 };
  }
  const firstRow = findRowAtOffset(offsets, Math.max(0, scrollTop));
  const lastRow = findRowAtOffset(
    offsets,
    Math.max(0, scrollTop + viewportHeight - 1)
  );
  return {
    startRow: Math.max(0, firstRow - bufferRows),
    endRow: Math.min(totalRows, lastRow + 1 + bufferRows),
  };
}

/** 已测行距的平均值，用于还没量到的行 */
export function getAveragePitch(
  pitches: (number | undefined)[],
  fallback: number
): number {
  let total = 0;
  let count = 0;
  for (const pitch of pitches) {
    if (pitch) {
      total += pitch;
      count++;
    }
  }
  return count > 0 ? total / count : fallback;
}
