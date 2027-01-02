// Ingredient / step list editor shared by the Post and Edit recipe screens.
//
// - There is always one empty box at the end: typing in it adds the next one,
//   so there is no "Add" button to hunt for.
// - Enter moves to the next box.
// - "Speak or paste" opens one big box: the user dictates with the keyboard
//   mic (Gboard / iOS dictation, works in Expo Go and in the APK) or pastes a
//   list, and it is split into separate items. Text with line breaks typed or
//   pasted straight into a box is split the same way.
import React, { useRef, useState } from 'react';
import { View, Modal, ScrollView, Keyboard } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput, Pressable, inputStyle, multilineStyle } from '../ui';
import { color, space, icon } from '../theme';

type Kind = 'ingredient' | 'step';

// Words that start a preparation note rather than a new ingredient, so
// "1 cup rice, washed" stays one item when commas are used as separators.
const PREP_WORDS = /^(washed|chopped|sliced|diced|minced|peeled|crushed|grated|cut|cubed|halved|beaten|softened|melted|optional|divided|to taste|for garnish|or more|or less|finely|roughly|thinly|potong|dipotong|hiris|dihiris|cincang|dicincang|tumbuk|ditumbuk|kisar|dikisar|basuh|dibasuh|secukup rasa|ikut suka)\b/i;

// Spoken separators: "next", "seterusnya" (Malay), "lepas tu".
const SPOKEN_SPLIT = /\b(?:next|seterusnya|lepas tu)\b/i;

function cleanItem(s: string, kind: Kind): string {
  let t = s
    .replace(/^\s*(?:[-*•·]+|\(?\d{1,2}[.)]|(?:step|langkah)\s*\d+\s*[:.)-]?)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (kind === 'ingredient') t = t.replace(/[.,;]+$/, '').trim();
  if (kind === 'step' && t) t = t[0].toUpperCase() + t.slice(1);
  return t;
}

/** Split dictated or pasted text into separate items. Exported for testing. */
export function splitItems(text: string, kind: Kind): string[] {
  let parts = text.split(/\r?\n|;/).flatMap(p => p.split(new RegExp(SPOKEN_SPLIT.source, 'gi')));
  if (kind === 'ingredient') {
    // Dictation often gives "2 cups rice, 1 tsp salt": split on commas too,
    // but keep "..., chopped" style notes attached to their ingredient.
    parts = parts.flatMap(p => {
      const out: string[] = [];
      for (const piece of p.split(',')) {
        if (out.length && PREP_WORDS.test(piece.trim())) out[out.length - 1] += ',' + piece;
        else out.push(piece);
      }
      return out;
    });
  }
  return parts.map(p => cleanItem(p, kind)).filter(Boolean);
}

export default function ListEditor({
  title, kind, items, onChange, firstPlaceholder, placeholder,
}: {
  title: string;
  kind: Kind;
  items: string[];
  onChange: (items: string[]) => void;
  firstPlaceholder: string;
  placeholder: string;
}) {
  const refs = useRef<Array<React.ComponentRef<typeof TextInput> | null>>([]);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [draft, setDraft] = useState('');

  // Filled items plus exactly one empty box at the end.
  const filled = items.slice();
  while (filled.length && !filled[filled.length - 1].trim()) filled.pop();
  const rows = [...filled, ''];

  const focus = (i: number) => setTimeout(() => refs.current[i]?.focus(), 50);

  const update = (i: number, val: string) => {
    if (/\r?\n/.test(val)) {
      // Enter in a multi-line step box, or pasted / dictated lines: split them
      const pieces = val.split(/\r?\n/).map(p => p.trim());
      const first = pieces.shift() ?? '';
      const extra = pieces.flatMap(p => splitItems(p, kind));
      const next = [...rows.slice(0, i), first, ...extra, ...rows.slice(i + 1)];
      onChange(next);
      focus(i + 1 + extra.length); // the box after the last new item
      return;
    }
    const next = rows.slice();
    next[i] = val;
    onChange(next);
  };

  const remove = (i: number) => onChange(rows.filter((_, idx) => idx !== i));

  const submit = (i: number) => {
    if (!rows[i].trim()) { Keyboard.dismiss(); return; }
    focus(i + 1);
  };

  const applyVoice = () => {
    const added = splitItems(draft, kind);
    if (added.length) onChange([...filled, ...added]);
    setDraft('');
    setVoiceOpen(false);
  };

  const label = kind === 'ingredient' ? 'ingredient' : 'step';
  const example = kind === 'ingredient'
    ? '“2 cups rice next 1 teaspoon salt next 3 cloves garlic, chopped”'
    : '“Wash the rice next Fry the onion until fragrant next Add the coconut milk”';
  const exampleMalay = kind === 'ingredient'
    ? '“2 cawan beras seterusnya 1 sudu garam seterusnya 3 ulas bawang putih”'
    : '“Basuh beras seterusnya Tumis bawang sampai wangi seterusnya Masukkan santan”';

  return (
    <View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: space.l, marginBottom: space.m }}>
        <Text style={{ fontSize: 20, lineHeight: 26, fontWeight: '600' }}>{title}</Text>
        <Pressable
          onPress={() => setVoiceOpen(true)}
          hitSlop={8}
          accessibilityLabel={`Speak or paste ${title.toLowerCase()}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}
        >
          <Ionicons name="mic-outline" size={icon.s} color={color.accent} />
          <Text style={{ fontSize: 14, color: color.accent }}>Speak or paste</Text>
        </Pressable>
      </View>

      {rows.map((val, i) => {
        const isLast = i === rows.length - 1;
        const ph = i === 0 ? firstPlaceholder : isLast ? `Add ${label}` : placeholder;
        return (
          <View
            key={i}
            style={{ flexDirection: 'row', alignItems: kind === 'step' ? 'flex-start' : 'center', gap: kind === 'step' ? space.s : space.xs, marginBottom: space.s }}
          >
            {kind === 'step' && (
              <Text mono style={{ width: 24, fontSize: 14, lineHeight: 48, color: color.textMuted }}>
                {String(i + 1).padStart(2, '0')}
              </Text>
            )}
            <TextInput
              ref={r => { refs.current[i] = r; }}
              value={val}
              onChangeText={v => update(i, v)}
              placeholder={ph}
              multiline={kind === 'step'}
              returnKeyType={kind === 'ingredient' ? 'next' : undefined}
              submitBehavior={kind === 'ingredient' ? 'submit' : undefined}
              onSubmitEditing={kind === 'ingredient' ? () => submit(i) : undefined}
              style={[kind === 'step' ? multilineStyle : inputStyle, { flex: 1 }]}
            />
            {isLast ? (
              <View style={{ width: 44 }} />
            ) : (
              <Pressable onPress={() => remove(i)} accessibilityLabel={`Remove ${label}`} style={{ width: 44, height: 48, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="trash-outline" size={18} color={color.textMuted} />
              </Pressable>
            )}
          </View>
        );
      })}

      <Modal visible={voiceOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setVoiceOpen(false)}>
        <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 56, paddingHorizontal: space.l, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
            <Pressable onPress={() => { setDraft(''); setVoiceOpen(false); }} hitSlop={8}>
              <Text style={{ fontSize: 15, color: color.textSecondary }}>Cancel</Text>
            </Pressable>
            <Text style={{ fontSize: 17, fontWeight: '600' }}>{title}</Text>
            <Pressable onPress={applyVoice} hitSlop={8}>
              <Text style={{ fontSize: 15, fontWeight: '500', color: color.accent }}>Add</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: space.xl, gap: space.m }} keyboardShouldPersistTaps="handled">
            <Text style={{ fontSize: 15, lineHeight: 22, color: color.textSecondary }}>
              Tap the mic on your keyboard and say each {label}. Say “next” (or “seterusnya”) between them, or press Enter. You can also paste a list.
            </Text>
            <Text style={{ fontSize: 13, lineHeight: 19, color: color.textMuted }}>e.g. {example}</Text>
            <Text style={{ fontSize: 13, lineHeight: 19, color: color.textMuted }}>In Malay: {exampleMalay}</Text>
            <Text style={{ fontSize: 13, lineHeight: 19, color: color.textMuted }}>
              The keyboard listens in its own language. To speak Malay, switch the keyboard to Bahasa Melayu first (the globe key), then tap the mic.
            </Text>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              autoFocus
              multiline
              placeholder={`Speak or paste your ${title.toLowerCase()} here`}
              style={[multilineStyle, { minHeight: 200 }]}
            />
            {draft.trim() ? (
              <View style={{ gap: space.xs }}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: color.textSecondary }}>
                  {splitItems(draft, kind).length} {label}{splitItems(draft, kind).length === 1 ? '' : 's'} will be added
                </Text>
                {splitItems(draft, kind).map((p, i) => (
                  <Text key={i} style={{ fontSize: 14, color: color.text }}>• {p}</Text>
                ))}
              </View>
            ) : null}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </View>
  );
}
