// Presentation rules use only public progress. Correctness-based momentum is result-only.
export function calculateMomentum(correctness: readonly boolean[]) {
  let current = 0;
  let maximum = 0;
  for (const correct of correctness) {
    current = correct ? current + 1 : 0;
    maximum = Math.max(maximum, current);
  }
  return { current, maximum };
}

export function battlePressure(
  questionIndex: number,
  own: number,
  opponent: number,
) {
  const close = own >= 2 && opponent >= 2 && Math.abs(own - opponent) <= 1;
  const final = questionIndex === 4;
  return { close, final, clutch: final && close };
}

export type ProgressTracker = {
  matchId: string;
  opponentId: string;
  count: number;
};
export function opponentAdvance(
  previous: ProgressTracker | null,
  next: ProgressTracker,
) {
  if (
    !previous ||
    previous.matchId !== next.matchId ||
    previous.opponentId !== next.opponentId
  )
    return { tracker: next, advanced: false };
  const advanced = next.count > previous.count;
  return {
    tracker: { ...next, count: Math.max(previous.count, next.count) },
    advanced,
  };
}
