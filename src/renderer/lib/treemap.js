/**
 * Squarified treemap (Bruls et al.) in a few dozen lines — no chart dependency for
 * the disk map. Items need `{ value > 0 }`; the returned copies carry pixel
 * rectangles `{ x, y, w, h }` inside the given width/height. Areas are proportional
 * to `value` and largest items come first, which is what makes the big offenders
 * readable at a glance.
 */
export function squarify(items, width, height) {
  const list = (items ?? []).filter((item) => Number(item.value) > 0);
  const total = list.reduce((sum, item) => sum + Number(item.value), 0);
  if (!list.length || total <= 0 || width <= 0 || height <= 0) return [];

  const scale = (width * height) / total;
  const nodes = list.map((item) => ({ ...item, area: Number(item.value) * scale }));
  const out = [];
  const rect = { x: 0, y: 0, w: width, h: height };
  let row = [];
  let rowArea = 0;

  const worst = (areas, sum, side) => {
    if (!areas.length || sum <= 0 || side <= 0) return Infinity;
    let max = 0;
    let min = Infinity;
    for (const area of areas) {
      if (area > max) max = area;
      if (area < min) min = area;
    }
    const side2 = side * side;
    const sum2 = sum * sum;
    return Math.max((side2 * max) / sum2, sum2 / (side2 * min));
  };

  const flush = () => {
    if (!row.length) return;
    // Lay the row along the shorter side of what is left, as a strip on the edge.
    if (rect.w >= rect.h) {
      const strip = rect.h > 0 ? Math.min(rect.w, rowArea / rect.h) : 0;
      let y = rect.y;
      for (const node of row) {
        const tileH = strip > 0 ? node.area / strip : 0;
        out.push({ ...node, x: rect.x, y, w: strip, h: tileH });
        y += tileH;
      }
      rect.x += strip;
      rect.w -= strip;
    } else {
      const strip = rect.w > 0 ? Math.min(rect.h, rowArea / rect.w) : 0;
      let x = rect.x;
      for (const node of row) {
        const tileW = strip > 0 ? node.area / strip : 0;
        out.push({ ...node, x, y: rect.y, w: tileW, h: strip });
        x += tileW;
      }
      rect.y += strip;
      rect.h -= strip;
    }
    row = [];
    rowArea = 0;
  };

  for (const node of nodes) {
    const side = Math.min(rect.w, rect.h);
    const areas = row.map((item) => item.area);
    if (!row.length || worst([...areas, node.area], rowArea + node.area, side) <= worst(areas, rowArea, side)) {
      row.push(node);
      rowArea += node.area;
    } else {
      flush();
      row = [node];
      rowArea = node.area;
    }
  }
  flush();
  return out;
}
