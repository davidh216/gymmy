import { getExercise } from './exercises';
import { fromDisplayWeight, toDisplayWeight } from './format';
import type { SetEntry, Units, Workout, WorkoutExercise } from './types';

/**
 * The coach's call for a lift's next session (double progression):
 * - up: every working set hit the top of the rep range, so add one plate step.
 * - reps: same weight, one more rep than last time (still inside the range).
 * - repeat: reps were missed (or it was max effort), so own this weight first.
 * - deload: missed twice in a row at the same weight, so drop about 10% and build back.
 */
export type CoachCall = 'up' | 'reps' | 'repeat' | 'deload';

export type CoachTarget = {
  call: CoachCall;
  /** kg */
  weight: number;
  reps: number;
  /** The weight it replaces, kg, for "was 225". */
  from: number;
};

/** Sets at or above this RPE count as max effort, which holds the weight. */
export const MAX_EFFORT_RPE = 9.5;

/** One plate step: 5 lb or 2.5 kg. */
export const plateStep = (units: Units) => (units === 'lb' ? 5 : 2.5);

/** How far below the load a lighter day may land; past this, one plate step is too big a cut. */
const MAX_LIGHTER_CUT = 0.15;

/**
 * About 90% of a load, rounded down to what plates make (5 lb or 2.5 kg steps), for lighter days.
 * Light loads stay put: a 10 lb dumbbell's next step down is half the weight, so reps ease off instead.
 */
export function lighterLoad(kg: number, units: Units): number {
  const step = plateStep(units);
  const display = toDisplayWeight(kg, units);
  const rounded = Math.floor((display * 0.9) / step + 1e-6) * step;
  return rounded > 0 && rounded >= display * (1 - MAX_LIGHTER_CUT) ? fromDisplayWeight(rounded, units) : kg;
}

/** The next plate step above a load in your units: 225 → 230, and 227.5 → 230 rather than 235. */
export function heavierLoad(kg: number, units: Units): number {
  const step = plateStep(units);
  const display = toDisplayWeight(kg, units);
  return fromDisplayWeight(Math.floor(display / step + 1e-6) * step + step, units);
}

/** "8–10" → [8, 10], "5" → [5, 5]; undefined when it isn't a rep count. */
export function repRange(reps?: string): [number, number] | undefined {
  const m = reps?.match(/^(\d+)(?:\s*[–-]\s*(\d+))?$/);
  if (!m) return undefined;
  const lo = Number(m[1]);
  const hi = m[2] ? Number(m[2]) : lo;
  return lo > 0 && hi >= lo ? [lo, hi] : undefined;
}

type Session = {
  endedAt: number;
  weight: number;
  sets: SetEntry[];
  /** Reps the coach asked for at this weight, when the session was prefilled by the coach. */
  asked?: number;
  /** Stopped well short of the planned sets, so it says little about the weight. */
  cutShort: boolean;
};

const DAY_MS = 86_400_000;
/** Sessions in the same rep range count for this long; after that, any recent session is a better guide. */
const SAME_KIND_DAYS = 56;
/** Two misses only make a stall when they're this close together. */
const STALL_DAYS = 28;

/**
 * Whether a past session trained a lift in this rep range. Plans often run a lift heavy one day
 * (6–8) and lighter another (10–12); each day's numbers should follow its own kind of day.
 * Plan sessions match on their target; free workouts on top-weight reps within two of the range.
 */
export function inRepRange(range: [number, number]) {
  return (e: WorkoutExercise): boolean => {
    const planned = repRange(e.target?.reps);
    if (planned) return planned[0] === range[0] && planned[1] === range[1];
    const sets = e.sets.filter((s) => s.done && !s.warmup && s.weight && s.reps);
    if (!sets.length) return false;
    const weight = Math.max(...sets.map((s) => s.weight!));
    const best = Math.max(...sets.filter((s) => s.weight === weight).map((s) => s.reps!));
    return best >= range[0] - 2 && best <= range[1] + 2;
  };
}

const sameWeight = (a: number, b: number) => Math.abs(a - b) < 0.01;

/**
 * Working sets at the heaviest weight from each session with this lift, newest first. Lighter plan
 * days are left out (they'd drag the weight down), and with a rep range, recent sessions in that
 * range come first. Each falls back to every session when nothing else is left.
 */
function recentTopSets(exerciseId: string, history: Workout[], count: number, range?: [number, number]): Session[] {
  const fits = range && inRepRange(range);
  const all: (Session & { fits: boolean; light: boolean })[] = [];
  for (const w of history) {
    const exercises = w.exercises.filter((e) => e.exerciseId === exerciseId);
    const sets = exercises.flatMap((e) => e.sets).filter((s) => s.done && !s.warmup && s.weight && s.reps);
    if (!sets.length) continue;
    const weight = Math.max(...sets.map((s) => s.weight!));
    const planned = Math.max(0, ...exercises.map((e) => e.target?.sets ?? 0));
    all.push({
      endedAt: w.endedAt,
      weight,
      sets: sets.filter((s) => s.weight === weight),
      asked: exercises.find((e) => e.coach && sameWeight(e.coach.weight, weight))?.coach?.reps,
      cutShort: planned > 0 && sets.length < planned - 1,
      fits: !fits || exercises.some(fits),
      light: Boolean(w.plan?.light),
    });
  }
  const full = all.filter((s) => !s.light);
  const pool = full.length ? full : all;
  const newest = Math.max(...pool.map((s) => s.endedAt));
  const fitting = pool.filter((s) => s.fits && newest - s.endedAt <= SAME_KIND_DAYS * DAY_MS);
  return (fitting.length ? fitting : pool).sort((a, b) => b.endedAt - a.endedAt).slice(0, count);
}

/**
 * Next session's weight and reps for a weighted lift, from its last two sessions.
 * `range` is the plan's rep range, and only recent sessions in that range count when there are any.
 * Without one the goal is the reps the coach asked for last time, or else last time's best set; later
 * sets dropping off is normal, so it takes three flat sessions (or two real misses) to call a stall.
 * Null for lifts with no weighted history (or that aren't weighted).
 */
export function nextTarget(
  exerciseId: string,
  history: Workout[],
  units: Units,
  range?: [number, number],
): CoachTarget | null {
  if (getExercise(exerciseId).kind !== 'weight') return null;
  const [last, before, earlier] = recentTopSets(exerciseId, history, 3, range);
  if (!last) return null;
  const repsOf = (session: Session) => session.sets.map((s) => s.reps!);
  const reps = repsOf(last);
  const goalOf = (session: Session) => (range ? range[1] : Math.max(session.asked ?? 0, ...repsOf(session)));
  const goal = goalOf(last);
  const floor = range ? range[0] : goal;
  const hitAll = reps.every((r) => r >= goal);
  const maxEffort = last.sets.some((s) => (s.rpe ?? 0) >= MAX_EFFORT_RPE);
  const from = last.weight;

  if (hitAll && !maxEffort && !last.cutShort) {
    return { call: 'up', weight: heavierLoad(from, units), reps: floor, from };
  }

  // A miss: below the plan's floor, or, without a plan, the best set short of what was asked.
  const missedIn = (session: Session) =>
    range ? repsOf(session).some((r) => r < range[0]) : Math.max(...repsOf(session)) < goalOf(session);
  const average = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  /** `next` followed `prev` at the same weight, soon after, with neither the best set nor the average better. */
  const noBetter = (next: Session, prev: Session) =>
    sameWeight(prev.weight, next.weight) &&
    next.endedAt - prev.endedAt <= STALL_DAYS * DAY_MS &&
    Math.max(...repsOf(next)) <= Math.max(...repsOf(prev)) &&
    average(repsOf(next)) <= average(repsOf(prev));
  const short = (session: Session) => repsOf(session).some((r) => r < goalOf(session));
  const missed = missedIn(last);
  // Stalled: missed twice running, or (without a plan) three sessions short of the goal, getting no better.
  const stalled =
    !hitAll &&
    ((missed && before && missedIn(before) && noBetter(last, before)) ||
      (!range &&
        before &&
        earlier &&
        short(before) &&
        short(earlier) &&
        noBetter(last, before) &&
        noBetter(before, earlier)));
  if (stalled) {
    const weight = lighterLoad(from, units);
    if (weight < from) return { call: 'deload', weight, reps: floor, from };
  }

  if (!missed && range && !hitAll) {
    return {
      call: 'reps',
      weight: from,
      reps: Math.min(range[1], Math.min(...reps) + 1),
      from,
    };
  }
  // Holding after a max-effort set at the top of the range keeps those reps rather than starting over.
  return { call: 'repeat', weight: from, reps: missed ? floor : Math.max(floor, Math.min(goal, ...reps)), from };
}

/** Prefill a session's sets with the coach's target: working sets at last time's top weight move together. */
export function applyTarget(sets: SetEntry[], target: CoachTarget): SetEntry[] {
  return sets.map((s) =>
    !s.warmup && (s.weight === undefined || sameWeight(s.weight, target.from))
      ? { ...s, weight: target.weight, reps: target.reps }
      : s,
  );
}
