// Pure Beat Contact Sheet Sampling & 3x2 / 4x2 Grid Layout (browser-safe, no Node builtins)

const round = (v, digits = 3) => Number(Number(v).toFixed(digits));

function resolveBeatSec(beat, cutStartSec, words = []) {
  if (!beat) return null;
  if (beat.atWord !== undefined && words[beat.atWord]) {
    return Number(words[beat.atWord].s);
  }
  if (beat.atLocalSec !== undefined) {
    return cutStartSec + Number(beat.atLocalSec);
  }
  if (beat.atSec !== undefined) {
    return Number(beat.atSec);
  }
  return null;
}

/**
 * Sample `count` (default 6) chronological timestamps inside a cut, prioritizing
 * explicit actor & camera beats and padding remaining slots evenly between start and end anchors.
 */
export function sampleCutBeatTimes(cut, { count = 6, words = [], beatOffsetSec = 0 } = {}) {
  const n = Math.max(2, Math.floor(count));
  const startSec = Number(cut?.startSec || 0);
  const endSec = Math.max(startSec + 0.05, Number(cut?.endSec || startSec + 1));
  const dur = endSec - startSec;

  const anchorStart = startSec + dur * 0.06;
  const anchorEnd = endSec - dur * 0.06;
  const minGap = dur / (n * 2.5);
  const interiorLow = startSec + dur * 0.08;
  const interiorHigh = endSec - dur * 0.08;
  const shiftBeat = (t) => Math.min(interiorHigh - 1e-4, Math.max(interiorLow + 1e-4, t + (Number(beatOffsetSec) || 0)));

  const rawBeats = [];
  for (const b of cut?.camera?.beats || []) {
    const t = resolveBeatSec(b, startSec, words);
    if (Number.isFinite(t)) rawBeats.push({ sec: shiftBeat(t), label: b.label || b.cam || 'cam-beat' });
  }
  for (const a of cut?.actors || []) {
    for (const b of a?.beats || []) {
      const t = resolveBeatSec(b, startSec, words);
      if (Number.isFinite(t)) rawBeats.push({ sec: shiftBeat(t), label: b.gesture || b.emotion || b.action || 'beat' });
    }
  }

  rawBeats.sort((a, b) => a.sec - b.sec);

  const dedupedBeats = [];
  for (const b of rawBeats) {
    if (b.sec <= interiorLow || b.sec >= interiorHigh) continue;
    if (dedupedBeats.some((d) => Math.abs(d.sec - b.sec) < minGap)) continue;
    dedupedBeats.push(b);
  }

  const maxInterior = Math.max(0, n - 2);
  let chosenBeats = dedupedBeats;
  if (dedupedBeats.length > maxInterior && maxInterior > 0) {
    chosenBeats = [];
    for (let i = 0; i < maxInterior; i++) {
      const idx = maxInterior === 1
        ? Math.floor(dedupedBeats.length / 2)
        : Math.round((i * (dedupedBeats.length - 1)) / (maxInterior - 1));
      chosenBeats.push(dedupedBeats[idx]);
    }
  }

  const samples = [
    { sec: anchorStart, kind: 'start', label: 'start' },
    ...chosenBeats.map((b) => ({ sec: b.sec, kind: 'beat', label: String(b.label).slice(0, 14) })),
    { sec: anchorEnd, kind: 'end', label: 'end' },
  ];

  // Fill any remaining slots in the largest time gaps so total length === n
  while (samples.length < n) {
    samples.sort((a, b) => a.sec - b.sec);
    let bestGap = -1;
    let bestMid = (anchorStart + anchorEnd) * 0.5;
    for (let i = 0; i < samples.length - 1; i++) {
      const gap = samples[i + 1].sec - samples[i].sec;
      if (gap > bestGap) {
        bestGap = gap;
        bestMid = (samples[i].sec + samples[i + 1].sec) * 0.5;
      }
    }
    samples.push({ sec: bestMid, kind: 'even', label: 'sample' });
  }

  samples.sort((a, b) => a.sec - b.sec);
  return samples.slice(0, n).map((s) => ({
    sec: round(s.sec, 3),
    frac: round((s.sec - startSec) / dur, 3),
    kind: s.kind,
    label: s.label,
  }));
}

/**
 * Compute a compact 3x2 (<= 6) or 4x2 (7-8) grid layout within maxWidth x maxHeight.
 */
export function computeContactSheetGrid({
  count = 6,
  tileAspect = 9 / 16,
  maxWidth = 1600,
  maxHeight = 1200,
  pad = 20,
  gap = 12,
  headerH = 52,
  labelH = 24,
} = {}) {
  const n = Math.max(1, Math.floor(count));
  const cols = n <= 6 ? 3 : 4;
  const rows = Math.ceil(n / cols);

  const availW = Math.max(60, maxWidth - pad * 2 - (cols - 1) * gap);
  const availH = Math.max(60, maxHeight - headerH - pad - rows * labelH - (rows - 1) * gap);

  const maxTileWByWidth = availW / cols;
  const maxTileWByHeight = (availH / rows) * tileAspect;
  const tileW = Math.max(40, Math.floor(Math.min(maxTileWByWidth, maxTileWByHeight)));
  const tileH = Math.max(40, Math.round(tileW / tileAspect));

  const width = pad * 2 + cols * tileW + (cols - 1) * gap;
  const height = headerH + rows * (labelH + tileH + gap) - gap + pad;

  const cells = [];
  for (let i = 0; i < n; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    cells.push({
      index: i,
      col,
      row,
      x: pad + col * (tileW + gap),
      y: headerH + row * (labelH + tileH + gap),
    });
  }

  return { cols, rows, tileW, tileH, labelH, headerH, width, height, cells };
}
