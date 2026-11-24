import { applyTarget, heavierLoad, lighterLoad, nextTarget, repRange } from '../coach';
import { fromDisplayWeight, toDisplayWeight } from '../format';
import type { SetEntry, Workout, WorkoutExercise } from '../types';

const lb = (v: number) => fromDisplayWeight(v, 'lb');
const showLb = (kg: number) => toDisplayWeight(kg, 'lb');
let n = 0;
const sets = (weight: number, reps: number[], extra: Partial<SetEntry> = {}): SetEntry[] =>
  reps.map((r) => ({ id: `s${n++}`, weight, reps: r, done: true, ...extra }));
const workout = (daysAgo: number, exerciseId: string, s: SetEntry[], extra: Partial<WorkoutExercise> = {}): Workout =>
  ({
    id: `w${n++}`,
    name: 'W',
    startedAt: Date.now() - daysAgo * 86_400_000 - 3_600_000,
    endedAt: Date.now() - daysAgo * 86_400_000,
    exercises: [{ id: `e${n++}`, exerciseId, sets: s, ...extra }],
  }) as Workout;

describe('repRange', () => {
  it('reads plan rep strings', () => {
    expect(repRange('8–10')).toEqual([8, 10]);
    expect(repRange('8-10')).toEqual([8, 10]);
    expect(repRange('5')).toEqual([5, 5]);
    expect(repRange('2 lengths')).toBeUndefined();
    expect(repRange(undefined)).toBeUndefined();
  });
});

describe('heavierLoad', () => {
  it('adds one plate step on the step grid', () => {
    expect(showLb(heavierLoad(lb(225), 'lb'))).toBe(230);
    expect(heavierLoad(100, 'kg')).toBe(102.5);
  });

  it('goes to the next step from an off-grid load, not a step and a half', () => {
    expect(showLb(heavierLoad(lb(227.5), 'lb'))).toBe(230);
    expect(showLb(heavierLoad(lb(12.5), 'lb'))).toBe(15);
    expect(heavierLoad(41.25, 'kg')).toBe(42.5);
    // Logged in kg, coached in lb: the next 5 lb mark above 137.8 lb.
    expect(showLb(heavierLoad(62.5, 'lb'))).toBe(140);
  });
});

describe('lighterLoad', () => {
  it('leaves light loads alone when one step down is far more than 10%', () => {
    expect(showLb(lighterLoad(lb(10), 'lb'))).toBe(10);
    expect(showLb(lighterLoad(lb(20), 'lb'))).toBe(20);
    expect(showLb(lighterLoad(lb(45), 'lb'))).toBe(40);
    expect(lighterLoad(100, 'kg')).toBe(90);
  });
});

describe('nextTarget', () => {
  it('adds weight when every set hit the goal', () => {
    const t = nextTarget('bench_press', [workout(2, 'bench_press', sets(lb(225), [5, 5, 5]))], 'lb');
    expect(t).toMatchObject({ call: 'up', reps: 5 });
    expect(showLb(t!.weight)).toBe(230);
  });

  it('holds the weight after a max-effort set', () => {
    const s = sets(lb(225), [5, 5, 5]);
    s[2].rpe = 10;
    expect(nextTarget('bench_press', [workout(2, 'bench_press', s)], 'lb')).toMatchObject({ call: 'repeat' });
  });

  it('repeats the weight when reps were missed', () => {
    const t = nextTarget('bench_press', [workout(2, 'bench_press', sets(lb(225), [5, 5, 3]))], 'lb');
    expect(t).toMatchObject({ call: 'repeat', reps: 5 });
    expect(showLb(t!.weight)).toBe(225);
  });

  it('deloads about 10% after two real misses at the same weight', () => {
    const asked = { coach: { call: 'repeat' as const, weight: lb(225), reps: 5, from: lb(225) } };
    const history = [
      workout(5, 'bench_press', sets(lb(225), [4, 4, 3]), asked),
      workout(2, 'bench_press', sets(lb(225), [4, 3, 3]), asked),
    ];
    const t = nextTarget('bench_press', history, 'lb');
    expect(t).toMatchObject({ call: 'deload', reps: 5 });
    expect(showLb(t!.weight)).toBe(200);
  });

  it('treats later sets dropping off as normal, and three flat sessions as a stall', () => {
    const flat = (daysAgo: number) => workout(daysAgo, 'bench_press', sets(80, [8, 7, 6]));
    expect(nextTarget('bench_press', [flat(5), flat(2)], 'kg')).toMatchObject({ call: 'repeat', weight: 80, reps: 8 });
    expect(nextTarget('bench_press', [flat(8), flat(5), flat(2)], 'kg')).toMatchObject({ call: 'deload', weight: 70 });
    // A better top set is progress, whatever the set count.
    const better = [workout(5, 'bench_press', sets(80, [8, 8, 8, 7])), workout(2, 'bench_press', sets(80, [9, 8, 6]))];
    expect(nextTarget('bench_press', better, 'kg')?.call).toBe('repeat');
  });

  it("doesn't add weight after falling short of what it asked for", () => {
    const asked = { coach: { call: 'up' as const, weight: lb(230), reps: 5, from: lb(225) } };
    const history = [
      workout(4, 'bench_press', sets(lb(225), [5, 5, 5])),
      workout(2, 'bench_press', sets(lb(230), [3, 3, 3]), asked),
    ];
    const t = nextTarget('bench_press', history, 'lb');
    expect(t).toMatchObject({ call: 'repeat', reps: 5 });
    expect(showLb(t!.weight)).toBe(230);
  });

  it('keeps going when the second miss still got more reps', () => {
    const history = [
      workout(5, 'bench_press', sets(lb(225), [5, 4, 3])),
      workout(2, 'bench_press', sets(lb(225), [5, 5, 4])),
    ];
    expect(nextTarget('bench_press', history, 'lb')?.call).toBe('repeat');
  });

  it('climbs reps inside a plan range before adding weight', () => {
    const history = [workout(2, 'bench_press', sets(60, [8, 9, 8]))];
    expect(nextTarget('bench_press', history, 'kg', [8, 10])).toMatchObject({
      call: 'reps',
      weight: 60,
      reps: 9,
    });
    const top = [workout(2, 'bench_press', sets(60, [10, 10, 10]))];
    expect(nextTarget('bench_press', top, 'kg', [8, 10])).toMatchObject({
      call: 'up',
      weight: 62.5,
      reps: 8,
    });
  });

  it('follows the same kind of day when a plan trains a lift heavy and light', () => {
    const planned = (daysAgo: number, reps: string, s: SetEntry[]): Workout => {
      const w = workout(daysAgo, 'overhead_press', s);
      w.exercises[0].target = { sets: s.length, reps };
      return w;
    };
    const history = [planned(3, '10–12', sets(lb(90), [12, 12, 12])), planned(7, '6–8', sets(lb(130), [8, 8, 8, 8]))];
    const heavy = nextTarget('overhead_press', history, 'lb', [6, 8]);
    expect(heavy).toMatchObject({ call: 'up', reps: 6 });
    expect(showLb(heavy!.weight)).toBe(135);
    expect(showLb(nextTarget('overhead_press', history, 'lb', [10, 12])!.weight)).toBe(95);
  });

  it('matches free workouts by reps and falls back to any session', () => {
    const history = [
      workout(2, 'overhead_press', sets(lb(90), [12, 12, 12])),
      workout(6, 'overhead_press', sets(lb(120), [7, 6, 6])),
    ];
    expect(nextTarget('overhead_press', history, 'lb', [6, 8])).toMatchObject({ call: 'reps', reps: 7 });
    const onlyLight = [workout(2, 'overhead_press', sets(lb(90), [12, 12, 12]))];
    expect(showLb(nextTarget('overhead_press', onlyLight, 'lb', [3, 5])!.weight)).toBe(95);
  });

  it('skips lighter plan days, so one easy session keeps the working weight', () => {
    const target = { target: { sets: 4, reps: '6–8' } };
    const light = workout(2, 'bench_press', sets(lb(200), [6, 6, 6, 6]), target);
    light.plan = { programId: 'p', week: 2, session: 1, light: true };
    const history = [light, workout(5, 'bench_press', sets(lb(225), [8, 8, 7, 7]), target)];
    const t = nextTarget('bench_press', history, 'lb', [6, 8]);
    expect(t).toMatchObject({ call: 'reps', reps: 8 });
    expect(showLb(t!.weight)).toBe(225);
  });

  it('keeps the reps when holding after a max-effort set at the top of the range', () => {
    const s = sets(60, [10, 10, 10]);
    s[2].rpe = 10;
    expect(nextTarget('bench_press', [workout(2, 'bench_press', s)], 'kg', [8, 10])).toMatchObject({
      call: 'repeat',
      weight: 60,
      reps: 10,
    });
  });

  it('lets recent sessions outrank an old one in the same rep range', () => {
    const old = workout(300, 'bench_press', sets(80, [8, 8, 8, 8]), { target: { sets: 4, reps: '6–8' } });
    const recent = workout(3, 'bench_press', sets(105, [5, 5, 5, 5, 5]), { target: { sets: 5, reps: '5' } });
    expect(nextTarget('bench_press', [old, recent], 'kg', [6, 8])?.from).toBe(105);
  });

  it('needs most of the planned sets before adding weight', () => {
    const one = workout(2, 'bench_press', sets(100, [10]), { target: { sets: 4, reps: '8–10' } });
    expect(nextTarget('bench_press', [one], 'kg', [8, 10])).toMatchObject({ call: 'repeat', weight: 100 });
  });

  it('ignores an old miss when judging a stall', () => {
    const history = [
      workout(400, 'bench_press', sets(100, [5, 5, 4]), { target: { sets: 3, reps: '6–8' } }),
      workout(2, 'bench_press', sets(100, [5, 4, 4]), { target: { sets: 3, reps: '6–8' } }),
    ];
    expect(nextTarget('bench_press', history, 'kg', [6, 8])?.call).toBe('repeat');
  });

  it('ignores warm-ups and back-off sets', () => {
    const s = [...sets(40, [5], { warmup: true }), ...sets(100, [5, 5]), ...sets(80, [3])];
    expect(nextTarget('squat', [workout(1, 'squat', s)], 'kg')).toMatchObject({
      call: 'up',
      weight: 102.5,
    });
  });

  it('has nothing to say without weighted history', () => {
    expect(nextTarget('bench_press', [], 'lb')).toBeNull();
    expect(nextTarget('plank', [workout(1, 'plank', [{ id: 'p', minutes: 1, done: true }])], 'lb')).toBeNull();
  });
});

describe('applyTarget', () => {
  it('moves only the working sets at the top weight', () => {
    const s = [...sets(40, [5], { warmup: true }), ...sets(100, [5, 5]), ...sets(80, [8])];
    const out = applyTarget(s, {
      call: 'up',
      weight: 102.5,
      reps: 5,
      from: 100,
    });
    expect(out.map((x) => x.weight)).toEqual([40, 102.5, 102.5, 80]);
  });
});
