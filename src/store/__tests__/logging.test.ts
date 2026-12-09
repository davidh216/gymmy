/* eslint-disable @typescript-eslint/no-require-imports -- inside a jest.mock factory */
import { fromDisplayWeight, toDisplayWeight } from '@/lib/format';
import { getProgram } from '@/lib/programs';
import { recordsOf } from '@/lib/sync';
import { lighterLoad, useGymmy } from '@/store/gymmy';

// Hoisted above the import by Jest.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const store = () => useGymmy.getState();

beforeEach(() => {
  store().reset();
  useGymmy.setState({ profile: { name: 'Alex', username: 'alex', weeklyGoal: 3, units: 'kg' } });
});

it('carries warm-ups, notes and rest times into the next workout, with the coach adding weight', () => {
  store().startWorkout({ exerciseIds: ['squat'] });
  const e = store().active!.exercises[0];
  store().updateExercise(e.id, { note: 'Belt on', rest: 180 });
  store().updateSet(e.id, e.sets[0].id, { weight: 60, reps: 5, done: true, warmup: true });
  store().updateSet(e.id, e.sets[1].id, { weight: 100, reps: 5, done: true, rpe: 8 });
  const finished = store().finishWorkout()!;
  expect(finished.exercises[0]).toMatchObject({ note: 'Belt on', rest: 180 });

  store().startWorkout({ exerciseIds: ['squat'] });
  const next = store().active!.exercises[0];
  expect(next).toMatchObject({ note: 'Belt on', rest: 180, coach: { call: 'up', weight: 102.5, reps: 5 } });
  expect(next.sets.map((s) => [s.weight, s.warmup ?? false, s.done, s.rpe])).toEqual([
    [60, true, false, undefined],
    [102.5, false, false, undefined],
  ]);
});

it('reorders exercises and stops at the ends', () => {
  store().startWorkout({ exerciseIds: ['squat', 'bench_press', 'deadlift'] });
  const ids = () => store().active!.exercises.map((e) => e.exerciseId);
  const [squat, , deadlift] = store().active!.exercises;
  store().moveExercise(deadlift.id, -1);
  expect(ids()).toEqual(['squat', 'deadlift', 'bench_press']);
  store().moveExercise(squat.id, -1);
  store().moveExercise(deadlift.id, 1);
  store().moveExercise(deadlift.id, 1);
  expect(ids()).toEqual(['squat', 'bench_press', 'deadlift']);
});

it('loads about 90% on lighter plan days, in steps the plates can make', () => {
  expect(lighterLoad(100, 'kg')).toBe(90);
  expect(lighterLoad(102.5, 'kg')).toBe(90);
  // 225 lb → 202.5 → 200 lb
  expect(toDisplayWeight(lighterLoad(fromDisplayWeight(225, 'lb'), 'lb'), 'lb')).toBe(200);
  expect(lighterLoad(1, 'kg')).toBe(1);
});

it('saves custom plans that work like built-in ones, and leaves them when deleted', () => {
  const id = store().saveCustomProgram({
    name: '  Push Pull Legs ',
    emoji: '💪',
    weeks: 6,
    days: [
      { name: 'Push', focus: '', exercises: [{ exerciseId: 'bench_press', sets: 4, reps: '6–8' }] },
      { name: 'Legs', focus: '', exercises: [{ exerciseId: 'squat', sets: 5, reps: '5' }] },
    ],
  });
  const program = getProgram(id)!;
  expect(program).toMatchObject({ name: 'Push Pull Legs', weeks: 6, daysPerWeek: 2 });
  expect(program.week(3)[1].name).toBe('Legs');

  store().startPlan(id);
  store().startPlanSession({ programId: id, week: 1, session: 2 });
  expect(store().active).toMatchObject({ name: 'Push Pull Legs · Legs', exercises: [{ exerciseId: 'squat' }] });
  expect(store().active!.exercises[0].sets).toHaveLength(5);
  store().discardWorkout();

  store().saveCustomProgram({ name: 'PPL', emoji: '🔥', weeks: 8, days: program.week(1) }, id);
  expect(getProgram(id)?.name).toBe('PPL');
  expect(store().customPrograms).toHaveLength(1);

  store().deleteCustomProgram(id);
  expect(getProgram(id)).toBeUndefined();
  expect(store().plan).toBeNull();
});

it('never makes a lighter day heavier, and carries notes from warm-up-only sessions', () => {
  expect(lighterLoad(2, 'kg')).toBe(2);
  store().startWorkout({ exerciseIds: ['squat'] });
  const e = store().active!.exercises[0];
  store().updateExercise(e.id, { note: 'Knee sleeves' });
  store().updateSet(e.id, e.sets[0].id, { weight: 40, reps: 5, done: true, warmup: true });
  store().finishWorkout();
  store().startWorkout({ exerciseIds: ['squat'] });
  expect(store().active!.exercises[0].note).toBe('Knee sleeves');
});

it('saves workout templates that start the same exercises', () => {
  const id = store().saveTemplate({ name: ' Arm day ', exerciseIds: ['barbell_curl', 'tricep_pushdown', 'barbell_curl'] });
  expect(store().templates[0]).toMatchObject({ id, name: 'Arm day', exerciseIds: ['barbell_curl', 'tricep_pushdown'] });
  store().startWorkout({ name: 'Arm day', exerciseIds: store().templates[0].exerciseIds });
  expect(store().active!.exercises.map((e) => e.exerciseId)).toEqual(['barbell_curl', 'tricep_pushdown']);
  store().discardWorkout();
  store().deleteTemplate(id);
  expect(store().templates).toEqual([]);
});

it('records where a workout happened, and lets you change it afterwards', () => {
  store().startWorkout({ exerciseIds: ['squat'] });
  store().setWorkoutLocation({ name: 'Iron Temple', gymId: 'g1' });
  const e = store().active!.exercises[0];
  store().updateSet(e.id, e.sets[0].id, { weight: 100, reps: 5, done: true });
  const finished = store().finishWorkout()!;
  expect(finished.location).toEqual({ name: 'Iron Temple', gymId: 'g1' });

  store().setWorkoutLocation({ name: 'Garage' }, finished.id);
  expect(store().workouts[0].location).toEqual({ name: 'Garage' });
  store().setWorkoutLocation(null, finished.id);
  expect('location' in store().workouts[0]).toBe(false);
});

it('logs weigh-ins, keeps typed ones over Health readings, and marks the weekly review seen', () => {
  store().logWeight(80.456, '2026-10-04');
  expect(store().weighIns['2026-10-04']).toMatchObject({ date: '2026-10-04', kg: 80.46 });
  expect(store().weighIns['2026-10-04'].source).toBeUndefined();

  const at = new Date(2026, 9, 4, 8).getTime();
  store().importHealthWeights([
    { kg: 79, at },
    { kg: 81, at: at + 86_400_000 },
  ]);
  expect(store().weighIns['2026-10-04'].kg).toBe(80.46);
  expect(store().weighIns['2026-10-05']).toMatchObject({ kg: 81, source: 'health' });

  store().deleteWeighIn('2026-10-04');
  expect(store().weighIns['2026-10-04']).toBeUndefined();

  // A Health reading saved as it is keeps its source, which keeps it out of the cloud backup.
  store().logWeight(81, '2026-10-06', 'health');
  expect(store().weighIns['2026-10-06']).toMatchObject({ kg: 81, source: 'health' });
  expect([...recordsOf(store()).keys()].filter((k) => k.startsWith('weigh_in'))).toEqual([]);

  store().seeWeightReview(100);
  store().seeWeightReview(50);
  expect(store().weightReviewSeen).toBe(100);
});

it('names the first buddy and starts the chosen plan at the end of onboarding', () => {
  const profile = { name: 'Alex', username: 'alex', weeklyGoal: 4, units: 'kg' as const, focus: 'event' as const };
  store().completeOnboarding(profile, 'kong', { nickname: '  Bruno ', planId: 'hyrox' });
  expect(store().collection.kong.nickname).toBe('Bruno');
  expect(store().plan?.programId).toBe('hyrox');
  expect(store().profile?.focus).toBe('event');

  store().renameCompanion('kong', 'Kong');
  expect('nickname' in store().collection.kong).toBe(false);

  store().completeOnboarding(profile, 'kong', { planId: 'nope' });
  expect(store().plan).toBeNull();
});

it('edits a finished workout: sets, name and times, re-checking records', () => {
  const day = 86_400_000;
  store().startWorkout({ exerciseIds: ['squat'] });
  let e = store().active!.exercises[0];
  store().updateSet(e.id, e.sets[0].id, { weight: 100, reps: 5, done: true });
  const first = store().finishWorkout()!;
  store().startWorkout({ exerciseIds: ['squat'] });
  e = store().active!.exercises[0];
  store().updateSet(e.id, e.sets[0].id, { weight: 90, reps: 5, done: true });
  const second = store().finishWorkout()!;
  expect(second.prs).toEqual([]);
  const xp = store().xp;

  const startedAt = second.startedAt - 10 * 60_000;
  const edit = {
    name: ' Heavy day ',
    startedAt,
    endedAt: startedAt + 45 * 60_000,
    exercises: second.exercises.map((x) => ({
      ...x,
      sets: [{ ...x.sets[0], weight: 120 }, { id: 'empty', done: false }],
    })),
  };
  store().updateWorkout(second.id, edit);
  const edited = store().workouts.find((w) => w.id === second.id)!;
  expect(edited).toMatchObject({ name: 'Heavy day', startedAt, endedAt: startedAt + 45 * 60_000 });
  expect(edited.exercises[0].sets.map((s) => s.weight)).toEqual([120]);
  expect(edited.prs.map((p) => p.exerciseId)).toEqual(['squat']);
  expect(store().xp).toBe(xp);

  // Moved before the first workout, it has nothing earlier to beat, and the list stays newest first.
  store().updateWorkout(second.id, { ...edit, startedAt: startedAt - day, endedAt: startedAt - day + 45 * 60_000 });
  expect(store().workouts.find((w) => w.id === second.id)!.prs).toEqual([]);
  expect(store().workouts.map((w) => w.id)).toEqual([first.id, second.id]);
});

it('re-checks later records when an earlier workout is edited or deleted', () => {
  const log = (weight: number) => {
    store().startWorkout({ exerciseIds: ['squat'] });
    const e = store().active!.exercises[0];
    store().updateSet(e.id, e.sets[0].id, { weight, reps: 1, done: true });
    const w = store().finishWorkout()!;
    // Space them out so each one is clearly later.
    const shifted = { ...w, startedAt: w.startedAt - (3 - store().workouts.length) * 86_400_000 };
    shifted.endedAt = shifted.startedAt + 3_600_000;
    useGymmy.setState((s) => ({ workouts: s.workouts.map((x) => (x.id === w.id ? shifted : x)) }));
    return shifted;
  };
  const w1 = log(100);
  const w2 = log(105);
  const w3 = log(110);
  const prsOf = (id: string) => store().workouts.find((w) => w.id === id)!.prs.map((p) => p.previous);
  expect([prsOf(w2.id), prsOf(w3.id)]).toEqual([[100], [105]]);

  // w2 drops below w1: no record there, and w3 now beat 100.
  store().updateWorkout(w2.id, {
    ...w2,
    exercises: w2.exercises.map((e) => ({ ...e, sets: [{ ...e.sets[0], weight: 90 }] })),
  });
  expect([prsOf(w2.id), prsOf(w3.id)]).toEqual([[], [100]]);

  // Without w1, w2 is the first squat (no record) and w3 beat 90.
  store().deleteWorkout(w1.id);
  expect([prsOf(w2.id), prsOf(w3.id)]).toEqual([[], [90]]);
});

it('holds the weight in a plan’s deload week instead of adding to it', () => {
  const done = (sessionWeek: number) => {
    store().startPlanSession({ programId: 'build-muscle', week: sessionWeek, session: 1 });
    const bench = store().active!.exercises[0];
    for (const s of bench.sets) store().updateSet(bench.id, s.id, { weight: 80, reps: 8, done: true });
    store().finishWorkout();
  };
  done(6);
  store().startPlanSession({ programId: 'build-muscle', week: 7, session: 1 });
  expect(store().active!.exercises[0]).toMatchObject({
    exerciseId: 'bench_press',
    coach: { call: 'up', weight: 82.5 },
  });
  store().discardWorkout();

  store().startPlanSession({ programId: 'build-muscle', week: 8, session: 1 });
  const deload = store().active!.exercises[0];
  expect(deload.coach).toBeUndefined();
  expect(deload.sets.map((s) => s.weight)).toEqual([80, 80]);
});

it('copies the last set, distance included, when adding a set', () => {
  store().startWorkout({ exerciseIds: ['run'] });
  const run = store().active!.exercises[0];
  store().updateSet(run.id, run.sets[0].id, { distance: 0.4, minutes: 2 });
  store().addSet(run.id);
  expect(store().active!.exercises[0].sets[1]).toMatchObject({ distance: 0.4, minutes: 2, done: false });
});

it('logs a workout on a past day, with records judged in date order', () => {
  const day = (d: number) => new Date(2026, 9, d, 18).getTime();
  const squat = (weight: number) => [
    { id: `e${weight}`, exerciseId: 'squat', sets: [{ id: 's', weight, reps: 5, done: false }, { id: 'empty', done: false }] },
  ];
  const log = (d: number, weight: number) =>
    store().logPastWorkout({ name: ' Legs ', startedAt: day(d) - 3_600_000, endedAt: day(d), exercises: squat(weight) })!;

  const first = log(10, 100);
  expect(first).toMatchObject({ name: 'Legs', endedAt: day(10), prs: [], companionId: 'kong' });
  // Empty sets are dropped and the rest count as done; sets earn rewards without a streak bonus.
  expect(first.exercises[0].sets).toEqual([{ id: 's', weight: 100, reps: 5, done: true }]);
  expect(first).toMatchObject({ xp: 58, gems: 25 });
  expect(store()).toMatchObject({ xp: 58, gems: 125, active: null, lastRewards: null });

  // A later day beats it: a record. Then an earlier, heavier day arrives from the notebook.
  const later = log(14, 110);
  expect(later.prs.map((p) => Math.round(p.previous))).toEqual([117]);
  const earlier = log(12, 120);
  expect(earlier.prs).toHaveLength(1);
  expect(store().workouts.map((w) => w.endedAt)).toEqual([day(14), day(12), day(10)]);
  // The Oct 14 workout no longer holds a record; what it earned stays.
  expect(store().workouts[0].prs).toEqual([]);
  expect(store().workouts[0].xp).toBe(later.xp);

  expect(store().logPastWorkout({ name: 'Nothing', startedAt: day(1) - 60_000, endedAt: day(1), exercises: [] })).toBeNull();
});
