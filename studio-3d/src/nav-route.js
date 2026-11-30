export function findNavRoute(room, from, to) {
  const { cell, grid, cols, rows } = room.nav || {};
  if (!cell || !grid?.length || !room.size) return [];
  const [halfW, halfD] = room.size.map((value) => value / 2);
  const toCell = ([x, z]) => [Math.floor((x + halfW) / cell), Math.floor((z + halfD) / cell)];
  const [startC, startR] = toCell(from);
  const [endC, endR] = toCell(to);
  const isFree = (c, r) => c >= 0 && r >= 0 && c < cols && r < rows && grid[r][c] === 0;
  if (!isFree(startC, startR) || !isFree(endC, endR)) return [];
  const key = (c, r) => r * cols + c;
  const endKey = key(endC, endR);
  const startKey = key(startC, startR);
  const open = [{ c: startC, r: startR, cost: 0, score: 0 }];
  const parents = new Map();
  const costs = new Map([[startKey, 0]]);
  while (open.length) {
    open.sort((a, b) => b.score - a.score);
    const { c, r, cost } = open.pop();
    const current = key(c, r);
    if (cost !== costs.get(current)) continue;
    if (current === endKey) {
      const route = [];
      for (let prev = endKey; prev !== undefined; prev = parents.get(prev)) {
        route.push([-halfW + (prev % cols + 0.5) * cell, -halfD + (Math.floor(prev / cols) + 0.5) * cell]);
      }
      return [from, ...route.reverse().slice(1, -1), to].filter((point, i, points) =>
        i === 0 || point[0] !== points[i - 1][0] || point[1] !== points[i - 1][1]);
    }
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const nc = c + dc;
      const nr = r + dr;
      if (!isFree(nc, nr) || (dc && dr && (!isFree(nc, r) || !isFree(c, nr)))) continue;
      const next = key(nc, nr);
      const nextCost = cost + Math.hypot(dc, dr);
      if (nextCost >= (costs.get(next) ?? Infinity)) continue;
      costs.set(next, nextCost);
      parents.set(next, current);
      open.push({ c: nc, r: nr, cost: nextCost, score: nextCost + Math.hypot(endC - nc, endR - nr) });
    }
  }
  return [];
}

export function sampleNavRoute(route, progress) {
  const segments = route.slice(1).map((to, index) => {
    const from = route[index];
    const dx = to[0] - from[0];
    const dz = to[1] - from[1];
    return { from, dx, dz, length: Math.hypot(dx, dz) };
  });
  let remaining = segments.reduce((sum, segment) => sum + segment.length, 0) * progress;
  for (const { from, dx, dz, length } of segments) {
    if (remaining <= length) {
      const u = length ? remaining / length : 0;
      return { x: from[0] + dx * u, z: from[1] + dz * u, yaw: Math.atan2(dx, dz) };
    }
    remaining -= length;
  }
  const [x, z] = route.at(-1);
  const last = segments.at(-1);
  return { x, z, yaw: last ? Math.atan2(last.dx, last.dz) : 0 };
}
