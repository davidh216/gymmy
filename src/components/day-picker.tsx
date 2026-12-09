import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, T, haptic } from '@/components/ui';
import { monthGrid } from '@/lib/workout-edit';
import { colors, radius, space } from '@/theme';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const pad = (n: number) => String(n).padStart(2, '0');
const key = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

/**
 * A month calendar for choosing a past day. Days after `max` can't be picked, and days in
 * `marked` (YYYY-MM-DD, e.g. days that already have a workout) show a dot.
 */
export function DayPicker({
  value,
  max,
  marked,
  onPick,
}: {
  value: number;
  max: number;
  marked?: Set<string>;
  onPick: (year: number, month: number, day: number) => void;
}) {
  const selected = new Date(value);
  const last = new Date(max);
  const [shown, setShown] = useState({ year: selected.getFullYear(), month: selected.getMonth() });
  const title = new Date(shown.year, shown.month, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const atLastMonth = shown.year === last.getFullYear() && shown.month === last.getMonth();
  const todayKey = key(last.getFullYear(), last.getMonth(), last.getDate());
  const selectedKey = key(selected.getFullYear(), selected.getMonth(), selected.getDate());

  const move = (by: number) => {
    haptic();
    setShown(({ year, month }) => {
      const d = new Date(year, month + by, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  };

  return (
    <View style={styles.root} testID="day-picker">
      <View style={styles.head}>
        <Pressable
          onPress={() => move(-1)}
          hitSlop={8}
          style={styles.arrow}
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          testID="day-picker-prev">
          <Icon name={{ ios: 'chevron.left', web: 'chevron_left' }} size={16} color={colors.text} />
        </Pressable>
        <T variant="heading" style={styles.title}>
          {title}
        </T>
        <Pressable
          onPress={() => move(1)}
          disabled={atLastMonth}
          hitSlop={8}
          style={[styles.arrow, atLastMonth && { opacity: 0.35 }]}
          accessibilityRole="button"
          accessibilityLabel="Next month"
          testID="day-picker-next">
          <Icon name={{ ios: 'chevron.right', web: 'chevron_right' }} size={16} color={colors.text} />
        </Pressable>
      </View>
      <View style={styles.week}>
        {WEEKDAYS.map((d, i) => (
          <T key={i} variant="label" color={colors.textFaint} style={styles.weekday}>
            {d}
          </T>
        ))}
      </View>
      {monthGrid(shown.year, shown.month).map((row, r) => (
        <View key={r} style={styles.week}>
          {row.map((day, c) => {
            if (!day) return <View key={c} style={styles.cell} />;
            const k = key(shown.year, shown.month, day);
            const future = k > todayKey;
            const on = k === selectedKey;
            return (
              <Pressable
                key={c}
                onPress={() => {
                  haptic();
                  onPick(shown.year, shown.month, day);
                }}
                disabled={future}
                style={styles.cell}
                accessibilityRole="button"
                accessibilityState={{ selected: on, disabled: future }}
                accessibilityLabel={`${new Date(shown.year, shown.month, day).toLocaleDateString('en-US', {
                  weekday: 'long',
                  month: 'long',
                  day: 'numeric',
                })}${marked?.has(k) ? ', has a workout' : ''}`}
                testID={`day-${k}`}>
                <View style={[styles.day, on && styles.dayOn, !on && k === todayKey && styles.today]}>
                  <T
                    variant="body"
                    color={on ? colors.accentInk : future ? colors.textFaint : colors.text}
                    style={[styles.dayText, future && { opacity: 0.4 }]}>
                    {day}
                  </T>
                </View>
                <View style={[styles.dot, marked?.has(k) && { backgroundColor: on ? colors.text : colors.accent }]} />
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 2, paddingTop: space.xs },
  head: { flexDirection: 'row', alignItems: 'center', marginBottom: space.xs },
  title: { flex: 1, textAlign: 'center' },
  arrow: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.cardHigh,
    alignItems: 'center',
    justifyContent: 'center',
  },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', paddingVertical: 2 },
  cell: { flex: 1, alignItems: 'center', paddingVertical: 2 },
  day: { width: 34, height: 34, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  dayOn: { backgroundColor: colors.accent },
  today: { borderWidth: 1, borderColor: colors.textFaint },
  dayText: { fontWeight: '600' },
  dot: { width: 4, height: 4, borderRadius: 2, marginTop: 1 },
});
