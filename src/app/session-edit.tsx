import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DayPicker } from '@/components/day-picker';
import { SetInput, setColumns } from '@/components/set-input';
import { Button, Card, Icon, T, haptic } from '@/components/ui';
import { useNow } from '@/hooks/use-now';
import { confirm } from '@/lib/confirm';
import { getExercise } from '@/lib/exercises';
import { defaultWorkoutName, formatDate, uid } from '@/lib/format';
import { workoutCalories } from '@/lib/calories';
import { healthCopyChanged } from '@/lib/health';
import type { SetEntry, Units, Workout, WorkoutExercise } from '@/lib/types';
import { dayKey } from '@/lib/recovery';
import { MAX_EDIT_MINUTES, MINUTE, durationMinutes, editProblem, onDay, shiftDays } from '@/lib/workout-edit';
import { replaceWorkoutInHealth, saveWorkoutToHealth } from '@/services/health';
import { useGymmy } from '@/store/gymmy';
import { usePicked } from '@/store/picker';
import { colors, radius, space } from '@/theme';

const PICK_TARGET = 'session-edit';
const formatTime = (ts: number) => new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
/** "Tue, Oct 13", with the year once it isn't this one. */
const formatDay = (ts: number, now: number) =>
  new Date(ts).getFullYear() === new Date(now).getFullYear()
    ? formatDate(ts)
    : new Date(ts).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

const NEW_MINUTES = 60;
/** Where a new past workout starts out: the day after the last one logged this way, else yesterday at 6 PM. */
let lastLoggedStart: number | null = null;
function newStart(now: number): number {
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(18, 0, 0, 0);
  if (lastLoggedStart === null) return yesterday.getTime();
  const next = shiftDays(lastLoggedStart, 1);
  return next + NEW_MINUTES * MINUTE <= now ? next : yesterday.getTime();
}

/**
 * Fix a finished workout: its name, when it happened, how long it took, and every set. Without
 * an id it logs a new workout on a past day instead (from a notebook, say).
 */
export default function SessionEditScreen() {
  const insets = useSafeAreaInsets();
  const now = useNow(60_000);
  const { id } = useLocalSearchParams<{ id?: string }>();
  const creating = !id;
  const workout = useGymmy((s) => s.workouts.find((w) => w.id === id));
  const units = useGymmy((s) => s.profile?.units ?? 'lb');
  const updateWorkout = useGymmy((s) => s.updateWorkout);
  const logPastWorkout = useGymmy((s) => s.logPastWorkout);
  const history = useGymmy((s) => s.workouts);
  const request = usePicked((s) => s.request);
  const take = usePicked((s) => s.take);

  // A new workout is named for its time of day ("Evening Session") until you type a name.
  const [typedName, setTypedName] = useState<string | null>(workout?.name ?? null);
  // Length keeps the finish time; moving the day or start shifts the whole workout.
  const [endedAt, setEndedAtRaw] = useState(() => workout?.endedAt ?? newStart(Date.now()) + NEW_MINUTES * MINUTE);
  const [minutes, setMinutesRaw] = useState(workout ? durationMinutes(workout) : NEW_MINUTES);
  const [minutesText, setMinutesText] = useState<string | null>(null);
  const [exercises, setExercisesRaw] = useState<WorkoutExercise[]>(workout?.exercises ?? []);
  const [picking, setPicking] = useState(false);
  const [calendar, setCalendar] = useState(creating);
  // Anything changed: leaving asks first, so a page of typed sets isn't lost to a stray swipe.
  const [dirty, setDirty] = useState(false);
  const touching = <V,>(setter: (v: V) => void) => (v: V) => {
    setDirty(true);
    setter(v);
  };
  const setEndedAt = touching<number | ((t: number) => number)>(setEndedAtRaw);
  const setMinutes = touching<number>(setMinutesRaw);
  const setExercises = touching<WorkoutExercise[] | ((xs: WorkoutExercise[]) => WorkoutExercise[])>(setExercisesRaw);
  const setName = touching<string>(setTypedName);
  const trainedDays = useMemo(
    () => new Set(history.filter((w) => w.id !== id).map((w) => dayKey(w.startedAt))),
    [history, id],
  );

  // Exercises chosen in the picker arrive when this screen is shown again.
  useFocusEffect(
    useCallback(() => {
      if (!picking) return;
      const ids = take(PICK_TARGET);
      if (!ids) return;
      setPicking(false);
      setDirty(true);
      setExercisesRaw((xs) => [
        ...xs,
        ...ids.map((exerciseId) => ({ id: uid(), exerciseId, sets: [{ id: uid(), done: true }] })),
      ]);
    }, [picking, take]),
  );

  if (!workout && !creating) {
    return (
      <View style={[styles.root, styles.center]}>
        <T variant="heading">Workout not found</T>
        <Button title="Close" variant="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  const startedAt = endedAt - minutes * MINUTE;
  const name = typedName ?? defaultWorkoutName(startedAt);
  const edit = { name, startedAt, endedAt, exercises };
  const problem = editProblem(edit, now);

  const updateExercise = (weId: string, fn: (e: WorkoutExercise) => WorkoutExercise) =>
    setExercises((xs) => xs.map((e) => (e.id === weId ? fn(e) : e)));
  const updateSet = (weId: string, setId: string, patch: Partial<SetEntry>) =>
    updateExercise(weId, (e) => ({ ...e, sets: e.sets.map((s) => (s.id === setId ? { ...s, ...patch } : s)) }));
  const setDuration = (m: number) => {
    setMinutes(Math.max(1, Math.min(MAX_EDIT_MINUTES, Math.round(m))));
    setMinutesText(null);
  };

  const leave = () => {
    if (!dirty) return router.back();
    confirm(
      creating ? 'Discard this workout?' : 'Discard your changes?',
      creating ? 'The sets you typed in won’t be saved.' : 'This workout stays as it was.',
      'Discard',
      () => router.back(),
    );
  };

  const save = () => {
    if (problem) return;
    haptic('success');
    if (!workout) {
      const logged = logPastWorkout(edit);
      if (logged) {
        lastLoggedStart = logged.startedAt;
        saveWorkoutToHealth(logged);
      }
      router.back();
      return;
    }
    updateWorkout(workout.id, edit);
    // Health keeps its own copy: replace it when what it shows (times, activity, distance) changed.
    const { workouts, weighIns, profile } = useGymmy.getState();
    const saved = workouts.find((w) => w.id === workout.id);
    const kcal = (w: Workout) => workoutCalories(w, weighIns, profile?.body)?.active;
    if (saved && healthCopyChanged(workout, saved, { before: kcal(workout), after: kcal(saved) })) {
      replaceWorkoutInHealth(saved);
    }
    router.back();
  };

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {/* Swiping the sheet away would skip the "discard?" question. */}
      <Stack.Screen options={{ gestureEnabled: !dirty }} />
      <View style={styles.header}>
        <Pressable onPress={leave} hitSlop={12} accessibilityRole="button" testID="edit-cancel">
          <T variant="heading" color={colors.textDim}>
            Cancel
          </T>
        </Pressable>
        <T variant="heading">{creating ? 'Log a past workout' : 'Edit workout'}</T>
        <Pressable onPress={save} disabled={!!problem} hitSlop={12} accessibilityRole="button" testID="edit-save">
          <T variant="heading" color={problem ? colors.textFaint : colors.accent}>
            Save
          </T>
        </Pressable>
      </View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xl }]}>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Workout name"
          placeholderTextColor={colors.textFaint}
          style={styles.name}
          maxLength={60}
          accessibilityLabel="Workout name"
          testID="edit-name"
        />

        <Card style={styles.when}>
          <Row label="Day">
            <Step label="Day before" icon="minus" onPress={() => setEndedAt((t) => shiftDays(t, -1))} />
            <Pressable
              onPress={() => setCalendar((open) => !open)}
              style={styles.value}
              accessibilityRole="button"
              accessibilityLabel={`${formatDay(startedAt, now)}. ${calendar ? 'Hide' : 'Show'} the calendar.`}
              testID="edit-day">
              <T variant="heading" color={colors.accent} style={{ textAlign: 'center' }}>
                {formatDay(startedAt, now)}
              </T>
            </Pressable>
            <Step
              label="Day after"
              icon="plus"
              disabled={shiftDays(endedAt, 1) > now}
              onPress={() => setEndedAt((t) => shiftDays(t, 1))}
            />
          </Row>
          {calendar && (
            <DayPicker
              value={startedAt}
              max={now}
              marked={trainedDays}
              onPick={(y, m, d) => {
                // Same start time on the chosen day, pulled back if that would end in the future.
                setEndedAt(Math.min(onDay(startedAt, y, m, d) + minutes * MINUTE, now));
                setCalendar(false);
              }}
            />
          )}
          <Row label="Start">
            <Step label="15 minutes earlier" icon="minus" onPress={() => setEndedAt((t) => t - 15 * MINUTE)} />
            <T variant="heading" style={styles.value}>
              {formatTime(startedAt)}
            </T>
            <Step
              label="15 minutes later"
              icon="plus"
              disabled={endedAt + 15 * MINUTE > now}
              onPress={() => setEndedAt((t) => t + 15 * MINUTE)}
            />
          </Row>
          <Row label="Length">
            <Step label="5 minutes shorter" icon="minus" onPress={() => setDuration(minutes - 5)} />
            <View style={styles.minutesBox}>
              <TextInput
                value={minutesText ?? String(minutes)}
                onChangeText={(t) => {
                  setMinutesText(t);
                  const n = parseInt(t, 10);
                  if (Number.isFinite(n) && n > 0) setMinutes(Math.min(MAX_EDIT_MINUTES, n));
                }}
                onBlur={() => setMinutesText(null)}
                keyboardType="number-pad"
                selectTextOnFocus
                style={styles.minutes}
                accessibilityLabel="Length in minutes"
                testID="edit-duration"
              />
              <T variant="caption" color={colors.textDim}>
                min
              </T>
            </View>
            <Step label="5 minutes longer" icon="plus" onPress={() => setDuration(minutes + 5)} />
          </Row>
          <T variant="caption" color={colors.textFaint}>
            Ends {formatTime(endedAt)}. Changing the length keeps the end time.
          </T>
        </Card>

        {exercises.map((e, ei) => (
          <ExerciseEditor
            key={e.id}
            index={ei}
            exercise={e}
            units={units}
            onSet={(setId, patch) => updateSet(e.id, setId, patch)}
            onRemoveSet={(setId) => updateExercise(e.id, (x) => ({ ...x, sets: x.sets.filter((s) => s.id !== setId) }))}
            onAddSet={() =>
              updateExercise(e.id, (x) => {
                const last = x.sets[x.sets.length - 1];
                const next: SetEntry = {
                  id: uid(),
                  weight: last?.weight,
                  reps: last?.reps,
                  minutes: last?.minutes,
                  distance: last?.distance,
                  done: true,
                };
                return { ...x, sets: [...x.sets, next] };
              })
            }
            onRemove={() =>
              confirm(
                `Remove ${getExercise(e.exerciseId).name}?`,
                'Its sets are removed when you save.',
                'Remove',
                () => setExercises((xs) => xs.filter((x) => x.id !== e.id)),
              )
            }
          />
        ))}

        <Button
          title="Add exercises"
          icon={{ ios: 'plus', web: 'add' }}
          variant="secondary"
          onPress={() => {
            request(PICK_TARGET);
            setPicking(true);
            router.push({ pathname: '/exercise-picker', params: { for: 'edit' } });
          }}
          testID="edit-add-exercises"
        />

        {problem ? (
          <T variant="caption" color={colors.flame} style={styles.note}>
            {problem}
          </T>
        ) : (
          <T variant="caption" color={colors.textFaint} style={styles.note}>
            {creating
              ? 'Saved on the day you pick. Records are re-checked, and the sets earn XP and gems.'
              : 'Empty sets are dropped. Records are re-checked; XP and gems stay as earned.'}
          </T>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ExerciseEditor({
  index,
  exercise,
  units,
  onSet,
  onRemoveSet,
  onAddSet,
  onRemove,
}: {
  index: number;
  exercise: WorkoutExercise;
  units: Units;
  onSet: (setId: string, patch: Partial<SetEntry>) => void;
  onRemoveSet: (setId: string) => void;
  onAddSet: () => void;
  onRemove: () => void;
}) {
  const ex = getExercise(exercise.exerciseId);
  const cols = setColumns(ex.kind, units);
  let working = 0;
  return (
    <Card style={styles.exercise}>
      <View style={styles.exerciseHead}>
        <T variant="heading" color={colors.accent} style={{ flex: 1 }}>
          {ex.name}
        </T>
        <Pressable onPress={onRemove} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remove ${ex.name}`}>
          <Icon name={{ ios: 'trash', web: 'delete' }} size={16} color={colors.textFaint} />
        </Pressable>
      </View>
      <View style={styles.setRow}>
        <T variant="label" color={colors.textFaint} style={styles.colSet}>
          Set
        </T>
        {cols.map((c) => (
          <T key={c.field} variant="label" color={colors.textFaint} style={styles.colHead}>
            {c.label}
          </T>
        ))}
        <View style={styles.colDelete} />
      </View>
      {exercise.sets.map((s, si) => {
        const label = s.warmup ? 'W' : String(++working);
        return (
          <View key={s.id} style={styles.setRow}>
            <Pressable
              onPress={() => onSet(s.id, { warmup: !s.warmup || undefined })}
              hitSlop={6}
              style={styles.colSet}
              accessibilityRole="button"
              accessibilityLabel={`Set ${si + 1}${s.warmup ? ', warm-up' : ''}. Tap to toggle warm-up.`}>
              <T variant="heading" color={s.warmup ? colors.flame : colors.textDim} style={{ textAlign: 'center' }}>
                {label}
              </T>
            </Pressable>
            {cols.map((c) => (
              <SetInput
                key={c.field}
                label={`${c.label}, ${ex.name} set ${si + 1}`}
                testID={`edit-${index + 1}-set-${si + 1}-${c.field}`}
                column={c}
                value={s[c.field]}
                placeholder="—"
                done={false}
                onChange={(v) => onSet(s.id, { [c.field]: v })}
              />
            ))}
            <Pressable
              onPress={() => onRemoveSet(s.id)}
              hitSlop={8}
              style={styles.colDelete}
              accessibilityRole="button"
              accessibilityLabel={`Delete set ${si + 1}`}>
              <Icon name={{ ios: 'xmark', web: 'close' }} size={14} color={colors.textFaint} />
            </Pressable>
          </View>
        );
      })}
      <Pressable onPress={onAddSet} style={styles.addSet} accessibilityRole="button">
        <T variant="caption" color={colors.textDim}>
          + Add set
        </T>
      </Pressable>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.row}>
      <T variant="label" color={colors.textFaint} style={styles.rowLabel}>
        {label}
      </T>
      {children}
    </View>
  );
}

function Step({
  label,
  icon,
  disabled,
  onPress,
}: {
  label: string;
  icon: 'plus' | 'minus';
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={() => {
        haptic();
        onPress();
      }}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.step, disabled && { opacity: 0.35 }]}>
      <Icon name={{ ios: icon, web: icon === 'plus' ? 'add' : 'remove' }} size={16} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { alignItems: 'center', justifyContent: 'center', gap: space.md },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: space.lg },
  content: { paddingHorizontal: space.lg, gap: space.md, maxWidth: 640, width: '100%', alignSelf: 'center' },
  name: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.text,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    height: 52,
    minWidth: 0,
  },
  when: { gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  rowLabel: { width: 56 },
  value: { flex: 1, textAlign: 'center' },
  step: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.cardHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  minutesBox: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs },
  minutes: {
    width: 64,
    height: 36,
    borderRadius: radius.sm,
    backgroundColor: colors.cardHigh,
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
  },
  exercise: { gap: space.xs },
  exerciseHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.xs },
  setRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  colSet: { width: 32 },
  colHead: { flex: 1, minWidth: 0, textAlign: 'center' },
  colDelete: { width: 24, alignItems: 'center' },
  addSet: {
    marginTop: space.xs,
    height: 34,
    borderRadius: radius.sm,
    backgroundColor: colors.cardHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  note: { textAlign: 'center' },
});
