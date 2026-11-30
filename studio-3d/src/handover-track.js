export function handoverTrack(cuts, cut) {
  if (!cut.handover?.continueFrom) return { cut, transfer: cut.handover };
  const prior = cuts.find((candidate) => candidate.id === cut.handover.continueFrom && candidate.startSec < cut.startSec);
  if (!prior?.handover || prior.handover.continueFrom) {
    throw new Error(`Cut ${cut.id}: continueFrom must reference a previous cut that starts a handover`);
  }
  return { cut: prior, transfer: prior.handover };
}
