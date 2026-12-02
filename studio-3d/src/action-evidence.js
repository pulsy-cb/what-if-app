import { evalSpeedEnvelope } from './speed-envelope.js';

export function actionElapsed(cut, tSec, startSec) {
  const duration = cut.endSec - cut.startSec;
  const local = evalSpeedEnvelope(cut.speedEnvelope, tSec - cut.startSec, duration);
  if (!local.active) return Math.max(0, tSec - startSec);
  const start = evalSpeedEnvelope(cut.speedEnvelope, Math.max(0, startSec - cut.startSec), duration);
  return Math.max(0, local.warpedLocalT - start.warpedLocalT);
}

export function actionEvidence(cuts, fps, resolveBeatTime) {
  return cuts.flatMap((cut) => {
    if (!cut.contact && (!cut.handover || cut.handover.continueFrom)) return [];
    const continued = cut.contact ? [] : cuts.filter((next) => next.handover?.continueFrom === cut.id);
    const segments = [cut, ...continued];
    let contactSec;
    if (cut.contact) {
      contactSec = resolveBeatTime(cut.contact, cut.startSec);
    } else {
      const start = resolveBeatTime(cut.handover, cut.startSec);
      const half = Math.max(0.4, cut.handover.durSec ?? cut.endSec - start) / 2;
      for (const segment of segments) {
        if (actionElapsed(segment, segment.endSec, start) < half) continue;
        let lo = segment.startSec;
        let hi = segment.endSec;
        for (let i = 0; i < 24; i++) {
          const mid = (lo + hi) / 2;
          if (actionElapsed(segment, mid, start) < half) lo = mid;
          else hi = mid;
        }
        contactSec = hi;
        break;
      }
    }
    const first = Math.ceil(cut.startSec * fps - 1e-6);
    const last = Math.ceil(segments.at(-1).endSec * fps - 1e-6) - 1;
    const clampFrame = (sec) => Math.min(last, Math.max(first, Math.round(sec * fps)));
    const sample = (phase, sec) => {
      const frame = clampFrame(sec);
      const time = frame / fps;
      const shot = segments.find((segment) => time >= segment.startSec && time < segment.endSec);
      return { phase, frame, time, cutId: shot?.id };
    };
    const intention = cut.contact?.intention || cut.label || `Transfer from ${cut.handover.donor} to ${cut.handover.receiver}`;
    const samples = Number.isFinite(contactSec) ? [
      sample('before', contactSec - 0.22),
      sample('contact', contactSec),
      sample('after', contactSec + 0.22),
    ] : [];
    const complete = samples.length === 3 && samples.every((item) => item.cutId) &&
      new Set(samples.map((item) => item.frame)).size === 3;
    return [{ cutId: cut.id, intention, samples, complete }];
  });
}
