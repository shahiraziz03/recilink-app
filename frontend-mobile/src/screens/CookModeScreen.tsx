import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View, ScrollView, Alert, Image, BackHandler,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useKeepAwake } from 'expo-keep-awake';
import * as Haptics from 'expo-haptics';
import apiClient from '../api/apiClient';
import { Text, Button, Check, Pressable } from '../ui';
import { color, space, radius, icon, control } from '../theme';

type Phase = 'prep' | 'cook' | 'done';

// Pull the first "X minutes / X sec / X hours" out of a step so we can offer a
// one-tap timer. Steps are plain strings, so this is a best-effort scan.
function parseDuration(text: string): number | null {
  const m = text.match(/(\d+)\s*(hours?|hrs?|minutes?|mins?|seconds?|secs?)/i);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  if (!n) return null;
  const unit = m[2].toLowerCase();
  if (unit.startsWith('h')) return n * 3600;
  if (unit.startsWith('m')) return n * 60;
  return n;
}

function fmt(total: number): string {
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `${mm}:${ss.toString().padStart(2, '0')}`;
}

export default function CookModeScreen({ route, navigation }: any) {
  useKeepAwake(); // don't let the screen sleep mid-cook

  const { title = 'Recipe', steps = [], ingredients = [], imageUrl } = route.params || {};

  const [phase, setPhase]         = useState<Phase>('prep');
  const [stepIndex, setStepIndex] = useState(0);
  const [checked, setChecked]     = useState<Set<number>>(new Set());

  // Finish / streak
  const [streak, setStreak]       = useState<number | null>(null);
  const [savingCook, setSavingCook] = useState(false);
  const [cooked, setCooked]       = useState(false);

  // Per-step timer
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [running, setRunning]         = useState(false);
  const intervalRef = useRef<any>(null);

  const totalSteps  = steps.length;
  const stepText    = steps[stepIndex] ?? '';
  const stepSeconds = useMemo(() => parseDuration(stepText), [stepText]);

  // Reset any running timer whenever the step changes.
  useEffect(() => {
    clearInterval(intervalRef.current);
    setRunning(false);
    setSecondsLeft(null);
  }, [stepIndex]);

  // Countdown tick.
  useEffect(() => {
    if (!running) return;
    intervalRef.current = setInterval(() => {
      setSecondsLeft(prev => {
        if (prev === null) return null;
        if (prev <= 1) {
          clearInterval(intervalRef.current);
          setRunning(false);
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          Alert.alert('Timer finished', `Step ${stepIndex + 1} is up`);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(intervalRef.current);
  }, [running, stepIndex]);

  const confirmExit = () => {
    Alert.alert('Leave cooking?', 'Your progress in this session will be lost.', [
      { text: 'Keep cooking', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => navigation.goBack() },
    ]);
    return true;
  };

  // Android hardware back → confirm instead of leaving instantly.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (phase === 'done') return false;
      return confirmExit();
    });
    return () => sub.remove();
  }, [phase]);

  const goNext = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    if (stepIndex < totalSteps - 1) setStepIndex(i => i + 1);
    else setPhase('done');
  };
  const goPrev = () => {
    Haptics.selectionAsync().catch(() => {});
    if (stepIndex > 0) setStepIndex(i => i - 1);
  };

  const toggleCheck = (i: number) => {
    setChecked(prev => {
      const next = new Set(prev);
      next.has(i) ? next.delete(i) : next.add(i);
      return next;
    });
  };

  const markCooked = async () => {
    if (savingCook || cooked) return;
    setSavingCook(true);
    try {
      const res = await apiClient.post('/profile/checkin');
      setStreak(res.data?.cooking_streak ?? null);
      setCooked(true);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } catch {
      Alert.alert('Couldn’t update your streak', 'Check your connection and try again.');
    } finally {
      setSavingCook(false);
    }
  };

  const pad2 = (n: number) => String(n).padStart(2, '0');

  // ── Header shared by prep/cook ────────────────────────────────────────────
  const Header = ({ subtitle }: { subtitle: string }) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', height: 56, paddingHorizontal: space.s, gap: space.xs }}>
      <Pressable
        onPress={confirmExit}
        accessibilityLabel="Leave cook mode"
        style={({ pressed }) => ({ width: 44, height: 44, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? color.raised : 'transparent' })}
      >
        <Ionicons name="close" size={icon.l} color={color.textSecondary} />
      </Pressable>
      <View style={{ flex: 1, paddingRight: space.l }}>
        <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: '500' }}>{title}</Text>
        <Text mono style={{ fontSize: 12, color: color.textMuted, marginTop: 2 }}>{subtitle}</Text>
      </View>
    </View>
  );

  // ── PREP: mise en place ───────────────────────────────────────────────────
  if (phase === 'prep') {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: color.bg }}>
        <Header subtitle={`${checked.size} of ${ingredients.length} ready`} />
        <ScrollView contentContainerStyle={{ paddingHorizontal: space.xl, paddingTop: space.l, paddingBottom: space.xxl }}>
          <Text style={{ fontSize: 28, lineHeight: 34, fontWeight: '500' }}>Mise en place</Text>
          <Text style={{ fontSize: 15, lineHeight: 22, color: color.textSecondary, marginTop: space.s, marginBottom: space.xxl }}>
            Tick off each ingredient once it’s on the counter
          </Text>

          <View style={{ backgroundColor: color.card, borderRadius: radius.card, borderWidth: 1, borderColor: color.hairline, overflow: 'hidden' }}>
            {ingredients.length === 0 ? (
              <Text style={{ padding: space.l, color: color.textMuted }}>No ingredients listed</Text>
            ) : ingredients.map((ing: string, i: number) => {
              const on = checked.has(i);
              return (
                <Pressable
                  key={i}
                  onPress={() => toggleCheck(i)}
                  style={({ pressed }) => ({
                    flexDirection: 'row', alignItems: 'center', gap: space.m,
                    minHeight: 52, paddingHorizontal: space.l, paddingVertical: space.m,
                    borderTopWidth: i === 0 ? 0 : 1, borderTopColor: color.hairline,
                    backgroundColor: pressed ? color.raised : 'transparent',
                  })}
                >
                  <Check on={on} />
                  <Text style={{ flex: 1, fontSize: 16, lineHeight: 22, color: on ? color.textMuted : color.text, textDecorationLine: on ? 'line-through' : 'none' }}>
                    {ing.charAt(0).toUpperCase() + ing.slice(1)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>

        <View style={{ paddingHorizontal: space.xl, paddingTop: space.m, paddingBottom: space.l, borderTopWidth: 1, borderTopColor: color.hairline }}>
          <Button
            title="Start cooking"
            icon="play"
            disabled={totalSteps === 0}
            onPress={() => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}); setPhase('cook'); }}
          />
        </View>
      </SafeAreaView>
    );
  }

  // ── DONE: the dish + streak ───────────────────────────────────────────────
  if (phase === 'done') {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: color.bg }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: space.xl }}>
          {imageUrl ? (
            <Image source={{ uri: imageUrl }} style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: radius.sheet, marginBottom: space.xxl }} resizeMode="cover" />
          ) : (
            <Ionicons name="checkmark-circle-outline" size={40} color={color.positive} style={{ marginBottom: space.l }} />
          )}
          <Text style={{ fontSize: 28, lineHeight: 34, fontWeight: '500' }}>Dish complete</Text>
          <Text style={{ fontSize: 15, lineHeight: 22, color: color.textSecondary, marginTop: space.s }}>
            You cooked {title}, all {totalSteps} steps
          </Text>

          {cooked && streak !== null && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, marginTop: space.xl }}>
              <Ionicons name="flame" size={icon.m} color={color.ember} />
              <Text mono style={{ fontSize: 16, fontWeight: '500' }}>
                {streak}-day cooking streak
              </Text>
            </View>
          )}
        </ScrollView>

        <View style={{ paddingHorizontal: space.xl, paddingBottom: space.l, gap: space.s }}>
          {!cooked ? (
            <Button title="Mark as cooked" icon="checkmark" loading={savingCook} onPress={markCooked} />
          ) : null}
          <Button title="Done" variant={cooked ? 'primary' : 'secondary'} onPress={() => navigation.goBack()} />
        </View>
      </SafeAreaView>
    );
  }

  // ── COOK: one step at a time ──────────────────────────────────────────────
  const progress = totalSteps > 0 ? (stepIndex + 1) / totalSteps : 0;
  const isLast = stepIndex === totalSteps - 1;
  const timerDone = secondsLeft === 0;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: color.bg }}>
      <Header subtitle={`Step ${pad2(stepIndex + 1)} / ${pad2(totalSteps)}`} />

      <View style={{ height: 4, backgroundColor: color.sunken, marginHorizontal: space.l, borderRadius: 2, overflow: 'hidden' }}>
        <View style={{ width: `${progress * 100}%`, height: '100%', backgroundColor: color.ember }} />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: space.xl, paddingTop: space.huge, paddingBottom: space.xxl, flexGrow: 1 }}>
        <Text mono style={{ fontSize: 14, color: color.textMuted, marginBottom: space.m }}>
          {pad2(stepIndex + 1)}
        </Text>
        {/* Large, calm step text — readable from across the counter */}
        <Text style={{ fontSize: 24, lineHeight: 34 }}>{stepText}</Text>

        {stepSeconds ? (
          <View style={{ marginTop: space.huge }}>
            {secondsLeft === null ? (
              <Button
                title={`Start ${fmt(stepSeconds)} timer`}
                icon="timer-outline"
                variant="secondary"
                size="m"
                style={{ alignSelf: 'flex-start' }}
                onPress={() => { setSecondsLeft(stepSeconds); setRunning(true); Haptics.selectionAsync().catch(() => {}); }}
              />
            ) : (
              <View style={{ backgroundColor: color.card, borderRadius: radius.card, borderWidth: 1, borderColor: color.hairline, paddingVertical: space.xxl, paddingHorizontal: space.l, alignItems: 'center' }}>
                <Text mono style={{ fontSize: 64, lineHeight: 72, fontWeight: '500', color: timerDone ? color.positive : color.text }}>
                  {fmt(secondsLeft)}
                </Text>
                <Text style={{ fontSize: 13, color: color.textMuted, marginTop: space.xs }}>
                  {timerDone ? 'Time’s up' : running ? 'Running' : 'Paused'}
                </Text>
                <View style={{ flexDirection: 'row', gap: space.s, marginTop: space.l }}>
                  <Button
                    title={running ? 'Pause' : 'Resume'}
                    icon={running ? 'pause' : 'play'}
                    variant="secondary" size="m"
                    disabled={timerDone}
                    onPress={() => setRunning(r => !r)}
                  />
                  <Button
                    title="Reset" icon="refresh" variant="ghost" size="m"
                    onPress={() => { setRunning(false); setSecondsLeft(null); }}
                  />
                </View>
              </View>
            )}
          </View>
        ) : null}
      </ScrollView>

      <View style={{ flexDirection: 'row', gap: space.s, paddingHorizontal: space.xl, paddingTop: space.m, paddingBottom: space.l, borderTopWidth: 1, borderTopColor: color.hairline }}>
        <Pressable
          onPress={goPrev}
          disabled={stepIndex === 0}
          accessibilityLabel="Previous step"
          style={({ pressed }) => ({
            width: control.l, height: control.l, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center',
            backgroundColor: pressed ? color.raised : color.card, borderWidth: 1, borderColor: color.hairlineStrong,
          })}
        >
          <Ionicons name="arrow-back" size={icon.m} color={stepIndex === 0 ? color.textDisabled : color.text} />
        </Pressable>
        <Button
          title={isLast ? 'Finish' : 'Next step'}
          iconRight={isLast ? 'checkmark' : 'arrow-forward'}
          style={{ flex: 1 }}
          onPress={goNext}
        />
      </View>
    </SafeAreaView>
  );
}
