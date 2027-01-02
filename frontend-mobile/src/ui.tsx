// Shared primitives. Screens import Text / TextInput from here instead of
// react-native so every string renders in Figtree (or DM Mono for figures),
// with fontWeight mapped to a real font file rather than synthetic bold.
import React, { forwardRef, useState } from 'react';
import {
  Text as RNText, TextInput as RNTextInput, TextProps, TextInputProps,
  StyleSheet, TextStyle, Pressable as RNPressable, PressableProps, View, ViewStyle,
  ActivityIndicator, StyleProp, Modal, Image,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { color, font, radius, control, space, shadow, icon as iconSize } from './theme';

function resolveFont(style: TextStyle, mono?: boolean): TextStyle {
  const w = String(style.fontWeight ?? '400');
  const heavy = w === 'bold' || Number(w) >= 600;
  const medium = !heavy && Number(w) >= 500;
  const family = mono || style.fontFamily === 'mono'
    ? (heavy || medium ? font.monoMedium : font.mono)
    : heavy ? font.semibold : medium ? font.medium : font.regular;
  const { fontWeight, fontStyle, ...rest } = style;
  return { ...rest, fontFamily: family };
}

// Pressable that resolves `style={({ pressed }) => ...}` itself and hands
// React Native a plain style. Function styles were being dropped on device,
// which lost widths, rows and positions on every pressable card and button.
export function Pressable({ style, onPressIn, onPressOut, ...props }: PressableProps) {
  const [pressed, setPressed] = useState(false);
  const resolved = typeof style === 'function'
    ? style({ pressed, hovered: false } as any)
    : style;
  return (
    <RNPressable
      {...props}
      onPressIn={e => { setPressed(true); onPressIn?.(e); }}
      onPressOut={e => { setPressed(false); onPressOut?.(e); }}
      style={StyleSheet.flatten(resolved as StyleProp<ViewStyle>)}
    />
  );
}

type MonoProp = { mono?: boolean };

export function Text({ style, mono, ...props }: TextProps & MonoProp) {
  const flat = (StyleSheet.flatten(style) ?? {}) as TextStyle;
  const s = resolveFont(flat, mono);
  return (
    <RNText
      {...props}
      style={[{ color: color.text }, s, mono && { fontVariant: ['tabular-nums'] }]}
    />
  );
}

export const TextInput = forwardRef<React.ComponentRef<typeof RNTextInput>, TextInputProps>(function TextInput(
  { style, placeholderTextColor, ...props }, ref,
) {
  const flat = (StyleSheet.flatten(style) ?? {}) as TextStyle;
  return (
    <RNTextInput
      ref={ref}
      placeholderTextColor={placeholderTextColor ?? color.textMuted}
      selectionColor={color.accent}
      {...props}
      // includeFontPadding off so Android centres text and placeholder like iOS
      style={[{ color: color.text, includeFontPadding: false }, resolveFont(flat)]}
    />
  );
});

// ── Button ──────────────────────────────────────────────────────────────────
type ButtonVariant = 'primary' | 'secondary' | 'ghost';

export function Button({
  title, onPress, variant = 'primary', icon, iconRight, loading, disabled,
  size = 'l', style,
}: {
  title: string;
  onPress?: PressableProps['onPress'];
  variant?: ButtonVariant;
  icon?: React.ComponentProps<typeof Ionicons>['name'];
  iconRight?: React.ComponentProps<typeof Ionicons>['name'];
  loading?: boolean;
  disabled?: boolean;
  size?: 'm' | 'l';
  style?: StyleProp<ViewStyle>;
}) {
  const off = disabled || loading;
  const fg =
    variant === 'primary' ? color.onAccent :
    variant === 'secondary' ? color.text : color.accent;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      style={({ pressed }) => [
        {
          height: control[size], borderRadius: radius.control,
          flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
          gap: space.s, paddingHorizontal: space.xl,
        },
        variant === 'primary' && { backgroundColor: pressed ? color.accentPressed : color.accent },
        variant === 'secondary' && {
          backgroundColor: pressed ? color.raised : color.card,
          borderWidth: 1, borderColor: color.hairlineStrong,
        },
        variant === 'ghost' && { backgroundColor: pressed ? color.raised : 'transparent' },
        off && variant === 'primary' && { backgroundColor: color.sunken },
        pressed && { transform: [{ scale: 0.98 }] },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={variant === 'primary' ? color.textMuted : color.accent} />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={iconSize.m} color={off ? color.textDisabled : fg} />}
          <Text style={{ fontSize: 16, fontWeight: '500', color: off ? color.textMuted : fg }}>{title}</Text>
          {iconRight && <Ionicons name={iconRight} size={iconSize.m} color={off ? color.textDisabled : fg} />}
        </>
      )}
    </Pressable>
  );
}

// ── Avatar: initial on a raised neutral disc ───────────────────────────────
export function Avatar({ name, size = 36, uri }: { name?: string | null; size?: number; uri?: string | null }) {
  if (uri) {
    return (
      <Image
        source={{ uri }}
        accessibilityLabel={name ? `${name}'s photo` : 'Profile photo'}
        style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color.raised, borderWidth: 1, borderColor: color.hairline }}
      />
    );
  }
  return (
    <View style={{
      width: size, height: size, borderRadius: size / 2, backgroundColor: color.raised,
      borderWidth: 1, borderColor: color.hairline, alignItems: 'center', justifyContent: 'center',
    }}>
      <Text style={{ fontSize: Math.round(size * 0.4), fontWeight: '500', color: color.textSecondary }}>
        {(name?.[0] ?? '?').toUpperCase()}
      </Text>
    </View>
  );
}

// ── Checkbox: 20px rounded square ──────────────────────────────────────────
export function Check({ on }: { on: boolean }) {
  return (
    <View style={{
      width: 20, height: 20, borderRadius: 6, borderWidth: 1.5,
      borderColor: on ? color.accent : color.textDisabled,
      backgroundColor: on ? color.accent : 'transparent',
      alignItems: 'center', justifyContent: 'center',
    }}>
      {on && <Ionicons name="checkmark" size={14} color={color.onAccent} />}
    </View>
  );
}

// ── Form field: label, optional hint, control ──────────────────────────────
// Single-line inputs: fixed height, text centred vertically.
export const inputStyle = {
  backgroundColor: color.card, borderWidth: 1, borderColor: color.hairlineStrong,
  borderRadius: radius.control, paddingHorizontal: space.m, paddingVertical: 0,
  height: 48, fontSize: 15, textAlignVertical: 'center',
} as const;

// Multi-line inputs: grow with the text, start at the top.
export const multilineStyle = {
  ...inputStyle,
  height: undefined, minHeight: 48, paddingTop: 13, paddingBottom: 13,
  lineHeight: 22, textAlignVertical: 'top',
} as const;

export function Field({
  label, hint, children, style,
}: { label: string; hint?: string; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ marginBottom: space.xl }, style]}>
      <Text style={{ fontSize: 14, fontWeight: '500', color: color.textSecondary, marginBottom: hint ? 2 : space.s }}>{label}</Text>
      {hint ? <Text style={{ fontSize: 13, color: color.textMuted, marginBottom: space.s }}>{hint}</Text> : null}
      {children}
    </View>
  );
}

// ── Empty state: one line icon, a title, a quiet line ──────────────────────
export function Empty({
  icon, title, body,
}: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; body?: string }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: space.giant, paddingHorizontal: space.xxl }}>
      <Ionicons name={icon} size={28} color={color.textDisabled} />
      <Text style={{ fontSize: 15, fontWeight: '500', color: color.text, marginTop: space.m }}>{title}</Text>
      {body ? (
        <Text style={{ fontSize: 13, lineHeight: 18, color: color.textMuted, marginTop: space.xs, textAlign: 'center' }}>{body}</Text>
      ) : null}
    </View>
  );
}

// ── Dropdown: field that opens a small option sheet ───────────────────────
type DropdownProps = {
  label: string;
  value: string;
  options: string[];
  onSelect: (val: string) => void;
};

export function Dropdown({ label, value, options, onSelect }: DropdownProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        style={({ pressed }) => [inputStyle, {
          flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
          backgroundColor: pressed ? color.raised : color.card,
        }]}
      >
        <Text style={{ fontSize: 15, color: value ? color.text : color.textMuted }}>{value || label}</Text>
        <Ionicons name="chevron-down" size={iconSize.s} color={color.textMuted} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade">
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(20,17,14,0.32)', justifyContent: 'center', paddingHorizontal: space.xxxl }} onPress={() => setOpen(false)}>
          <View style={[{ backgroundColor: color.card, borderRadius: radius.card, overflow: 'hidden', paddingVertical: space.xs }, shadow.float]}>
            {options.map(opt => {
              const on = opt === value;
              return (
                <Pressable
                  key={opt}
                  onPress={() => { onSelect(opt); setOpen(false); }}
                  style={({ pressed }) => ({
                    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                    height: 48, paddingHorizontal: space.xl, backgroundColor: pressed ? color.raised : 'transparent',
                  })}
                >
                  <Text style={{ fontSize: 15, color: on ? color.accent : color.text, fontWeight: on ? '500' : '400' }}>{opt}</Text>
                  {on && <Ionicons name="checkmark" size={iconSize.s} color={color.accent} />}
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

