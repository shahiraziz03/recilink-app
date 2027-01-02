import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  View, Image, ScrollView, ActivityIndicator, Alert, Modal, TextInput as RNTextInput, FlatList, Keyboard, Platform,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { userStorage } from '../userStorage';
import apiClient from '../api/apiClient';
import { Text, TextInput, Button, Avatar, Check, Empty, Pressable } from '../ui';
import { color, space, radius, icon, control } from '../theme';

const SHOPPING_KEY = 'shopping_list';
const PANTRY_KEY   = 'pantry_items';
type PantryItem = { id: string; name: string };
// Per ingredient line: do they already have it at home, or on their list?
type LineStatus = { canonical: string | null; at_home: boolean; on_list: boolean };

// One parsed ingredient line (backend services/ingredient_parser.py)
type IngredientDetail = {
  raw?: string | null; name: string; quantity: number | null; quantity_max?: number | null;
  unit: string | null; note: string | null; group?: string | null;
};

const FRACTIONS: [number, string][] = [[0.125, '⅛'], [0.25, '¼'], [0.333, '⅓'], [0.5, '½'], [0.667, '⅔'], [0.75, '¾']];
// 1.5 -> "1½", 0.333 -> "⅓", 2.25 -> "2¼"; other values to one decimal
function niceNumber(x: number): string {
  const whole = Math.floor(x + 1e-9);
  const rest = x - whole;
  if (rest < 0.04) return String(whole);
  const frac = FRACTIONS.find(([v]) => Math.abs(v - rest) < 0.04);
  if (frac) return whole ? `${whole}${frac[1]}` : frac[1];
  return (Math.round(x * 10) / 10).toString();
}
// "2 cup", "5–6 clove", "½ tsp"; factor scales by servings
function formatAmount(d: IngredientDetail, factor: number): string {
  if (d.quantity == null) return '';
  const q = niceNumber(d.quantity * factor);
  const range = d.quantity_max != null ? `–${niceNumber(d.quantity_max * factor)}` : '';
  return `${q}${range}${d.unit ? ` ${d.unit}` : ''}`;
}

type Recipe = {
  id: number; title: string; description: string | null;
  cuisine: string | null; difficulty: string | null;
  prep_time: number | null; cook_time: number | null; servings: number | null;
  ingredients: string[]; steps: string[]; tags: string[] | null;
  ingredient_details?: IngredientDetail[] | null;
  image_url: string | null; contributor_id: number | null;
  contributor_username: string | null;
  saves_count: number; comments_count: number;
};
type Rating = { average: number | null; count: number; my_rating: number | null };
type Comment = { id: number; user_id: number; username: string; content: string; created_at: string };
type ShoppingItem = { id: string; name: string; checked: boolean; category: string };

export default function RecipeDetailScreen({ route, navigation }: any) {
  const { recipeId } = route.params;
  const insets = useSafeAreaInsets();

  const [recipe, setRecipe]         = useState<Recipe | null>(null);
  const [loading, setLoading]       = useState(true);
  // FR25: 'not_found' = the server says the recipe doesn't exist (404);
  // 'failed' = no connection, timeout or server error, worth retrying
  const [error, setError]           = useState<null | 'not_found' | 'failed'>(null);
  const [currentUserId, setCurrentUserId] = useState<number | null>(null);

  // Ingredient cart
  const [selected, setSelected]       = useState<Set<number>>(new Set());
  const [status, setStatus]           = useState<LineStatus[] | null>(null);
  // Servings shown; amounts scale with it (null = recipe's own servings)
  const [serves, setServes]           = useState<number | null>(null);

  // Save / like
  const [saved, setSaved]           = useState(false);
  const [savesCount, setSavesCount] = useState(0);
  const [saveLoading, setSaveLoading] = useState(false);
  const [rating, setRating]         = useState<Rating>({ average: null, count: 0, my_rating: null });

  // Comments
  const [commentsModal, setCommentsModal] = useState(false);
  const [comments, setComments]           = useState<Comment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [newComment, setNewComment]       = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const commentInputRef = useRef<React.ComponentRef<typeof RNTextInput>>(null);
  // Keyboard height while the comments sheet is open. On iPhone the sheet
  // starts below the top of the screen, so KeyboardAvoidingView under-measures
  // and the comment box ended up behind the keyboard; padding by the real
  // keyboard height keeps it just above. Android resizes the window itself.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    if (!commentsModal || Platform.OS !== 'ios') return;
    const show = Keyboard.addListener('keyboardWillShow', e => setKeyboardHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardHeight(0));
    return () => { show.remove(); hide.remove(); setKeyboardHeight(0); };
  }, [commentsModal]);

  const loadRecipe = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiClient.get(`/recipes/${recipeId}`),
      apiClient.get(`/social/recipes/${recipeId}/is-saved`).catch(() => ({ data: { saved: false } })),
    ]).then(([recipeRes, savedRes]) => {
      apiClient.get(`/social/recipes/${recipeId}/rating`).then(r => setRating(r.data)).catch(() => {});
      const r: Recipe = recipeRes.data;
      setRecipe(r);
      setSavesCount(r.saves_count ?? 0);
      setSaved(savedRes.data.saved ?? false);
      checkIngredients(r.ingredients, true);
    }).catch((e: any) => setError(e?.response?.status === 404 ? 'not_found' : 'failed'))
      .finally(() => setLoading(false));
  }, [recipeId]);

  useEffect(() => {
    AsyncStorage.getItem('user').then(raw => {
      if (raw) setCurrentUserId(JSON.parse(raw).id ?? null);
    });
    loadRecipe();
  }, [loadRecipe]);

  // Coming back from the Pantry tab (e.g. after "Done shopping"): refresh the
  // At home / On list tags, but keep whatever the user has ticked.
  const recipeRef = useRef<Recipe | null>(null);
  recipeRef.current = recipe;
  useFocusEffect(useCallback(() => {
    if (recipeRef.current) checkIngredients(recipeRef.current.ingredients, false);
  }, []));

  const handleToggleSave = async () => {
    if (saveLoading) return;
    setSaveLoading(true);
    try {
      const res = await apiClient.post(`/social/recipes/${recipeId}/save`);
      setSaved(res.data.saved);
      setSavesCount(res.data.saves_count);
    } catch { /* silent */ }
    finally { setSaveLoading(false); }
  };

  // 1–5 stars; tapping again changes your rating (FR37, FR38)
  const rate = async (stars: number) => {
    const prev = rating;
    setRating({ ...rating, my_rating: stars });
    try {
      const res = await apiClient.put(`/social/recipes/${recipeId}/rating`, { stars });
      setRating(res.data);
    } catch {
      setRating(prev);
      Alert.alert('Couldn’t save rating', 'Check your connection and try again.');
    }
  };

  const openComments = async () => {
    setCommentsModal(true);
    setCommentsLoading(true);
    try {
      const res = await apiClient.get(`/social/recipes/${recipeId}/comments`);
      setComments(res.data);
    } catch { setComments([]); }
    finally { setCommentsLoading(false); }
  };

  const submitComment = async () => {
    const text = newComment.trim();
    if (!text) return;
    setPostingComment(true);
    try {
      const res = await apiClient.post(`/social/recipes/${recipeId}/comments`, { content: text });
      setComments(prev => [...prev, res.data]);
      setNewComment('');
      if (recipe) setRecipe({ ...recipe, comments_count: (recipe.comments_count ?? 0) + 1 });
    } catch {
      Alert.alert('Couldn’t post comment', 'Check your connection and try again.');
    } finally { setPostingComment(false); }
  };

  // Compare the recipe's lines with the pantry and shopping list (both stored
  // on the phone) using the server's ingredient matching. If that fails, fall
  // back to exact name matches so the page still works offline.
  const readLocal = async () => {
    const [p, l] = await Promise.all([userStorage.getItem(PANTRY_KEY), userStorage.getItem(SHOPPING_KEY)]);
    const pantry: PantryItem[] = p ? JSON.parse(p) : [];
    const list: ShoppingItem[] = l ? JSON.parse(l) : [];
    return { pantry, list };
  };

  const checkIngredients = async (lines: string[], preselect: boolean) => {
    const { pantry, list } = await readLocal();
    let result: LineStatus[];
    try {
      const res = await apiClient.post('/recipes/ingredient-status', {
        lines, pantry: pantry.map(x => x.name), shopping: list.map(x => x.name),
      });
      result = res.data;
    } catch {
      const have = new Set(pantry.map(x => x.name.toLowerCase()));
      const onList = new Set(list.map(x => x.name.toLowerCase()));
      result = lines.map(l => ({ canonical: null, at_home: have.has(l.toLowerCase()), on_list: onList.has(l.toLowerCase()) }));
    }
    setStatus(result);
    if (preselect) setSelected(new Set(result.flatMap((st, i) => (st.at_home || st.on_list ? [] : [i]))));
  };

  // "Have it": put a missing ingredient into the pantry instead of buying it
  const markHaveIt = async (i: number) => {
    if (!recipe || !status) return;
    const name = status[i]?.canonical || recipe.ingredients[i];
    const { pantry } = await readLocal();
    if (!pantry.some(x => x.name.toLowerCase() === name.toLowerCase())) {
      await userStorage.setItem(PANTRY_KEY, JSON.stringify([...pantry, { id: `${Date.now()}`, name }]));
    }
    setStatus(prev => prev && prev.map((st, j) => (j === i ? { ...st, at_home: true } : st)));
    setSelected(prev => { const next = new Set(prev); next.delete(i); return next; });
  };

  const toggleSelect = (i: number) => {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(i) ? next.delete(i) : next.add(i);
      return next;
    });
  };

  const handleAddToCart = async () => {
    if (!recipe) return;
    const toAdd = recipe.ingredients.filter((_, i) => selected.has(i));
    if (toAdd.length === 0) { Alert.alert('Nothing selected', 'Tick the ingredients you need to buy.'); return; }
    try {
      const raw = await userStorage.getItem(SHOPPING_KEY);
      const existing: ShoppingItem[] = raw ? JSON.parse(raw) : [];
      const existingNames = new Set(existing.map(i => i.name.toLowerCase()));
      const newItems: ShoppingItem[] = toAdd
        .filter(ing => !existingNames.has(ing.toLowerCase()))
        .map(ing => ({ id: Date.now().toString() + Math.random(), name: ing.charAt(0).toUpperCase() + ing.slice(1), checked: false, category: 'Produce' }));
      await userStorage.setItem(SHOPPING_KEY, JSON.stringify([...existing, ...newItems]));
      setStatus(prev => prev && prev.map((st, i) => (selected.has(i) ? { ...st, on_list: true } : st)));
      setSelected(new Set());
      const skipped = toAdd.length - newItems.length;
      Alert.alert('Added to shopping list', `${newItems.length} ingredient${newItems.length !== 1 ? 's' : ''} added${skipped > 0 ? `, ${skipped} already on the list` : ''}`,
        [{ text: 'View list', onPress: () => navigation.navigate('Match') }, { text: 'OK' }]);
    } catch { Alert.alert('Couldn’t update the list', 'Try again in a moment.'); }
  };

  const formatTime = (dt: string) => {
    const d = new Date(dt);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: color.bg }}>
        <ActivityIndicator color={color.textMuted} />
      </View>
    );
  }

  if (error || !recipe) {
    const notFound = error === 'not_found';
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: color.bg, justifyContent: 'center', alignItems: 'center' }}>
        {notFound ? (
          <Empty icon="alert-circle-outline" title="Recipe not found" body="It may have been removed by its owner" />
        ) : (
          <Empty icon="cloud-offline-outline" title="Couldn’t load this recipe" body="Check your connection and try again" />
        )}
        <View style={{ flexDirection: 'row', gap: space.m }}>
          <Button title="Go back" variant="secondary" size="m" onPress={() => navigation.goBack()} />
          {!notFound && <Button title="Try again" icon="refresh" size="m" onPress={loadRecipe} />}
        </View>
      </SafeAreaView>
    );
  }

  const meta = [recipe.cuisine, recipe.difficulty].filter(Boolean).join(' · ');
  const facts = [
    recipe.prep_time ? { label: 'Prep', value: `${recipe.prep_time} min` } : null,
    recipe.cook_time ? { label: 'Cook', value: `${recipe.cook_time} min` } : null,
    recipe.servings ? { label: 'Serves', value: `${recipe.servings}` } : null,
  ].filter(Boolean) as { label: string; value: string }[];
  // Parsed parts of each line, matched on the original text (staples are
  // hidden from the list, so match by line, not by position)
  const details = recipe.ingredient_details || [];
  const detailFor = (line: string) => details.find(d => d.raw != null && d.raw.toLowerCase() === line.toLowerCase());
  const canScale = !!recipe.servings && details.some(d => d.quantity != null);
  const servesNow = serves ?? recipe.servings ?? 1;
  const factor = recipe.servings ? servesNow / recipe.servings : 1;
  const allSelected = selected.size === recipe.ingredients.length;
  const haveCount = status ? status.filter(st => st.at_home).length : 0;
  const onlyMissingSelected = !!status && [...selected].every(i => !status[i]?.at_home);
  const hasSteps = recipe.steps && recipe.steps.length > 0;

  const SectionTitle = ({ title, right }: { title: string; right?: React.ReactNode }) => (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: space.m }}>
      <Text style={{ fontSize: 20, lineHeight: 26, fontWeight: '600' }}>{title}</Text>
      {right}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: color.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: space.giant }}>
        {/* Hero photo — the moment of this screen */}
        <View>
          {recipe.image_url ? (
            <Image source={{ uri: recipe.image_url }} style={{ width: '100%', height: 320 }} resizeMode="cover" />
          ) : (
            <View style={{ width: '100%', height: 200, backgroundColor: color.raised }} />
          )}
          <Pressable
            onPress={() => navigation.goBack()}
            accessibilityLabel="Back"
            style={({ pressed }) => ({
              position: 'absolute', top: insets.top + space.s, left: space.l,
              width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
              backgroundColor: pressed ? color.raised : 'rgba(255,255,255,0.92)',
            })}
          >
            <Ionicons name="arrow-back" size={icon.m} color={color.text} />
          </Pressable>
        </View>

        <View style={{ paddingHorizontal: space.xl, paddingTop: space.xxl }}>
          {meta ? <Text style={{ fontSize: 13, color: color.textSecondary, marginBottom: space.s }}>{meta}</Text> : null}
          <Text style={{ fontSize: 28, lineHeight: 34, fontWeight: '500' }}>{recipe.title}</Text>

          {/* Contributor */}
          {recipe.contributor_username && (
            <Pressable
              onPress={() => {
                if (recipe.contributor_id === currentUserId) {
                  navigation.getParent()?.navigate('Profile');
                } else {
                  navigation.navigate('PublicProfile', { userId: recipe.contributor_id });
                }
              }}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.m, marginTop: space.l, opacity: pressed ? 0.7 : 1 })}
            >
              <Avatar name={recipe.contributor_username} size={32} />
              <Text style={{ fontSize: 15, fontWeight: '500', flex: 1 }}>
                {recipe.contributor_id === currentUserId ? 'You' : recipe.contributor_username}
              </Text>
              <Ionicons name="chevron-forward" size={icon.s} color={color.textMuted} />
            </Pressable>
          )}

          {recipe.description ? (
            <Text style={{ fontSize: 15, lineHeight: 22, color: color.textSecondary, marginTop: space.l }}>{recipe.description}</Text>
          ) : null}

          {/* Facts — kitchen-timer figures */}
          {facts.length > 0 && (
            <View style={{ flexDirection: 'row', marginTop: space.xxl, paddingVertical: space.m, borderTopWidth: 1, borderBottomWidth: 1, borderColor: color.hairline }}>
              {facts.map((f, i) => (
                <View key={f.label} style={{ flex: 1, paddingLeft: i === 0 ? 0 : space.l, borderLeftWidth: i === 0 ? 0 : 1, borderColor: color.hairline }}>
                  <Text style={{ fontSize: 12, color: color.textMuted }}>{f.label}</Text>
                  <Text mono style={{ fontSize: 16, fontWeight: '500', marginTop: 2 }}>{f.value}</Text>
                </View>
              ))}
            </View>
          )}

          {/* Primary action + social */}
          <View style={{ flexDirection: 'row', gap: space.s, marginTop: space.xxl }}>
            {hasSteps ? (
              <Button
                title="Cook now"
                icon="flame-outline"
                style={{ flex: 1 }}
                onPress={() => navigation.navigate('CookMode', {
                  title: recipe.title,
                  steps: recipe.steps,
                  ingredients: recipe.ingredients,
                  imageUrl: recipe.image_url,
                  recipeId: recipe.id,
                })}
              />
            ) : <View style={{ flex: 1 }} />}
            <Pressable
              onPress={handleToggleSave}
              disabled={saveLoading}
              accessibilityLabel={saved ? 'Unsave recipe' : 'Save recipe'}
              style={({ pressed }) => [socialBtn, pressed && { backgroundColor: color.raised }]}
            >
              <Ionicons name={saved ? 'heart' : 'heart-outline'} size={icon.m} color={saved ? color.accent : color.textSecondary} />
              <Text mono style={{ fontSize: 14, color: saved ? color.accent : color.textSecondary }}>{savesCount}</Text>
            </Pressable>
            <Pressable
              onPress={openComments}
              accessibilityLabel="Comments"
              style={({ pressed }) => [socialBtn, pressed && { backgroundColor: color.raised }]}
            >
              <Ionicons name="chatbubble-outline" size={18} color={color.textSecondary} />
              <Text mono style={{ fontSize: 14, color: color.textSecondary }}>{recipe.comments_count ?? 0}</Text>
            </Pressable>
          </View>

          {/* Rating */}
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.xl, gap: space.m }}>
            <View style={{ flexDirection: 'row', gap: 2 }}>
              {[1, 2, 3, 4, 5].map(n => (
                <Pressable key={n} hitSlop={6} onPress={() => rate(n)} accessibilityLabel={`Rate ${n} star${n > 1 ? 's' : ''}`}>
                  <Ionicons
                    name={(rating.my_rating ?? 0) >= n ? 'star' : 'star-outline'}
                    size={24}
                    color={(rating.my_rating ?? 0) >= n ? color.accent : color.textMuted}
                  />
                </Pressable>
              ))}
            </View>
            <Text style={{ fontSize: 13, color: color.textMuted, flex: 1 }}>
              {rating.count > 0
                ? `${rating.average?.toFixed(1)} from ${rating.count} rating${rating.count > 1 ? 's' : ''}${rating.my_rating ? ' · yours: ' + rating.my_rating : ''}`
                : rating.my_rating ? `You rated ${rating.my_rating}` : 'Tap to rate'}
            </Text>
          </View>

          {/* Ingredients */}
          <View style={{ marginTop: space.huge }}>
            <SectionTitle
              title="Ingredients"
              right={
                <Pressable
                  hitSlop={8}
                  onPress={() => setSelected(allSelected ? new Set() : new Set(recipe.ingredients.map((_, i) => i)))}
                >
                  <Text style={{ fontSize: 14, color: color.accent }}>{allSelected ? 'Clear' : 'Select all'}</Text>
                </Pressable>
              }
            />
            {status && (
              <Text style={{ fontSize: 13, color: color.textMuted, marginTop: -space.s, marginBottom: space.m }}>
                <Text mono style={{ fontSize: 13, color: color.textMuted }}>{haveCount}</Text> of{' '}
                <Text mono style={{ fontSize: 13, color: color.textMuted }}>{recipe.ingredients.length}</Text> at home · salt, sugar, oil and water not listed
              </Text>
            )}
            {canScale && (
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.m }}>
                <Text style={{ fontSize: 14, color: color.textSecondary }}>
                  Servings{servesNow !== recipe.servings ? ` · amounts for ${servesNow}, recipe is for ${recipe.servings}` : ''}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
                  <Pressable
                    onPress={() => setServes(Math.max(1, servesNow - 1))}
                    disabled={servesNow <= 1}
                    accessibilityLabel="Fewer servings"
                    style={{ width: 36, height: 36, borderRadius: radius.control, borderWidth: 1, borderColor: color.hairlineStrong, alignItems: 'center', justifyContent: 'center', opacity: servesNow <= 1 ? 0.4 : 1 }}
                  >
                    <Ionicons name="remove" size={icon.s} color={color.text} />
                  </Pressable>
                  <Text mono style={{ fontSize: 17, minWidth: 28, textAlign: 'center' }}>{servesNow}</Text>
                  <Pressable
                    onPress={() => setServes(Math.min(50, servesNow + 1))}
                    accessibilityLabel="More servings"
                    style={{ width: 36, height: 36, borderRadius: radius.control, borderWidth: 1, borderColor: color.hairlineStrong, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Ionicons name="add" size={icon.s} color={color.text} />
                  </Pressable>
                </View>
              </View>
            )}
            <View style={{ backgroundColor: color.card, borderRadius: radius.card, borderWidth: 1, borderColor: color.hairline, overflow: 'hidden' }}>
              {recipe.ingredients.map((ing, i) => {
                const isSelected = selected.has(i);
                const d = detailFor(ing);
                const amount = d ? formatAmount(d, factor) : '';
                const label = d?.name ? d.name : ing;
                const note = d ? [d.note, d.group ? `for the ${d.group}` : null].filter(Boolean).join(' · ') : '';
                const st = status?.[i];
                const atHome = !!st?.at_home;
                const onList = !!st?.on_list;
                return (
                  <Pressable
                    key={i}
                    onPress={() => toggleSelect(i)}
                    style={({ pressed }) => ({
                      flexDirection: 'row', alignItems: 'center', gap: space.m,
                      minHeight: 48, paddingHorizontal: space.l, paddingVertical: space.m,
                      borderTopWidth: i === 0 ? 0 : 1, borderTopColor: color.hairline,
                      backgroundColor: pressed ? color.raised : 'transparent',
                    })}
                  >
                    <Check on={isSelected} />
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 15, lineHeight: 20, color: atHome && !isSelected ? color.textMuted : color.text }}>
                        {amount ? <Text mono style={{ fontSize: 15, fontWeight: '500' }}>{amount}  </Text> : null}
                        {label.charAt(0).toUpperCase() + label.slice(1)}
                      </Text>
                      {note ? <Text style={{ fontSize: 12, lineHeight: 16, color: color.textMuted, marginTop: 2 }}>{note}</Text> : null}
                    </View>
                    {atHome ? (
                      <Text style={{ fontSize: 12, color: color.positive }}>At home</Text>
                    ) : onList ? (
                      <Text style={{ fontSize: 12, color: color.textMuted }}>On list</Text>
                    ) : status ? (
                      <Pressable onPress={() => markHaveIt(i)} hitSlop={8} accessibilityLabel={`I have ${ing}`}>
                        <Text style={{ fontSize: 12, color: color.accent }}>Have it</Text>
                      </Pressable>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
            <Button
              title={selected.size === 0
                ? 'Nothing to add'
                : `Add ${selected.size}${onlyMissingSelected ? ' missing' : ''} to shopping list`}
              icon="basket-outline"
              variant="secondary"
              disabled={selected.size === 0}
              onPress={handleAddToCart}
              style={{ marginTop: space.m }}
            />
          </View>

          {/* Steps */}
          {hasSteps && (
            <View style={{ marginTop: space.huge }}>
              <SectionTitle title="Steps" right={<Text mono style={{ fontSize: 13, color: color.textMuted }}>{recipe.steps.length}</Text>} />
              {recipe.steps.map((step, i) => (
                <View
                  key={i}
                  style={{
                    flexDirection: 'row', gap: space.m, paddingVertical: space.l,
                    borderTopWidth: i === 0 ? 0 : 1, borderTopColor: color.hairline,
                  }}
                >
                  <Text mono style={{ width: 24, fontSize: 14, lineHeight: 22, color: color.textMuted }}>
                    {String(i + 1).padStart(2, '0')}
                  </Text>
                  <Text style={{ flex: 1, fontSize: 15, lineHeight: 22 }}>{step}</Text>
                </View>
              ))}
            </View>
          )}

          {recipe.tags && recipe.tags.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.xxl }}>
              {recipe.tags.map((tag, i) => (
                <View key={i} style={{ backgroundColor: color.raised, paddingHorizontal: space.s, paddingVertical: space.xs, borderRadius: radius.tag }}>
                  <Text style={{ color: color.textSecondary, fontSize: 13 }}>#{tag}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {/* Similar recipes */}
          <Pressable
            onPress={() => navigation.navigate('SimilarRecipes', { recipeId: recipe.id, recipeTitle: recipe.title })}
            style={({ pressed }) => ({
              flexDirection: 'row', alignItems: 'center', gap: space.m, marginTop: space.huge,
              padding: space.l, borderRadius: radius.card, borderWidth: 1, borderColor: color.hairline,
              backgroundColor: pressed ? color.raised : color.card,
            })}
          >
            <Ionicons name="git-network-outline" size={icon.m} color={color.textSecondary} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '500' }}>Similar recipes</Text>
              <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }}>Matched by shared ingredients</Text>
            </View>
            <Ionicons name="chevron-forward" size={icon.s} color={color.textMuted} />
          </Pressable>
        </View>
      </ScrollView>

      {/* Comments */}
      <Modal visible={commentsModal} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setCommentsModal(false)}>
        <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
          <View style={{ flex: 1, paddingBottom: keyboardHeight > 0 ? keyboardHeight : insets.bottom }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 56, paddingHorizontal: space.l, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.s }}>
                <Text style={{ fontSize: 17, fontWeight: '600' }}>Comments</Text>
                <Text mono style={{ fontSize: 13, color: color.textMuted }}>{comments.length}</Text>
              </View>
              <Pressable onPress={() => setCommentsModal(false)} hitSlop={8} accessibilityLabel="Close">
                <Ionicons name="close" size={icon.l} color={color.textSecondary} />
              </Pressable>
            </View>

            {commentsLoading ? (
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <ActivityIndicator color={color.textMuted} />
              </View>
            ) : (
              <FlatList
                data={comments}
                keyExtractor={c => c.id.toString()}
                style={{ flex: 1 }}
                contentContainerStyle={{ padding: space.l }}
                ListEmptyComponent={<Empty icon="chatbubble-outline" title="No comments yet" body="Cooked it? Say how it turned out" />}
                renderItem={({ item }) => (
                  <View style={{ flexDirection: 'row', gap: space.m, marginBottom: space.xl }}>
                    <Avatar name={item.username} size={32} />
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 2 }}>
                        <Text style={{ fontSize: 14, fontWeight: '500' }}>{item.username}</Text>
                        <Text mono style={{ fontSize: 12, color: color.textMuted }}>{formatTime(item.created_at)}</Text>
                      </View>
                      <Text style={{ fontSize: 15, lineHeight: 22, color: color.textSecondary }}>{item.content}</Text>
                    </View>
                  </View>
                )}
              />
            )}

            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.s, padding: space.m, borderTopWidth: 1, borderTopColor: color.hairline, backgroundColor: color.card }}>
              <TextInput
                ref={commentInputRef}
                value={newComment}
                onChangeText={setNewComment}
                placeholder="Add a comment"
                multiline
                style={{ flex: 1, minHeight: 44, maxHeight: 96, backgroundColor: color.raised, borderRadius: radius.control, paddingHorizontal: space.m, paddingTop: 12, paddingBottom: 12, fontSize: 15 }}
              />
              <Pressable
                onPress={submitComment}
                disabled={postingComment || !newComment.trim()}
                accessibilityLabel="Post comment"
                style={{ width: 44, height: 44, borderRadius: radius.control, backgroundColor: newComment.trim() ? color.accent : color.sunken, alignItems: 'center', justifyContent: 'center' }}
              >
                {postingComment
                  ? <ActivityIndicator size="small" color={color.onAccent} />
                  : <Ionicons name="arrow-up" size={icon.m} color={newComment.trim() ? color.onAccent : color.textDisabled} />}
              </Pressable>
            </View>
          </View>
        </SafeAreaView>
      </Modal>
    </View>
  );
}

const socialBtn = {
  height: control.l, minWidth: 64, paddingHorizontal: space.m, borderRadius: radius.control,
  flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 6,
  backgroundColor: color.card, borderWidth: 1, borderColor: color.hairlineStrong,
};
