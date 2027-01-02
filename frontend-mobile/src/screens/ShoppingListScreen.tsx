import React, { useState, useCallback, useRef, useEffect } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import {
  View, TextInput as RNTextInput, SectionList, Modal, Alert, KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator, FlatList, Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import apiClient from '../api/apiClient';
import { Text, TextInput, Button, Check, Empty, Pressable } from '../ui';
import { color, space, radius, icon } from '../theme';
import { DIET_OPTIONS } from '../diets';

type ShoppingItem  = { id: string; name: string; checked: boolean; category: string };
type PantryItem    = { id: string; name: string };
type Suggestion    = { id: number; title: string; image_url: string | null; cuisine?: string | null; missing_ingredients: string[]; missing_count: number; match_percent?: number };
// An ingredient worth buying: how many recipes it would complete on its own
type ToBuy         = { name: string; category: string; unlocks: number; closer: number; on_list: boolean; recipes: { id: number; title: string }[] };
type CanCookItem   = { id: number; title: string; image_url: string | null; ingredient_count: number };

const SHOPPING_KEY = 'shopping_list';
const PANTRY_KEY   = 'pantry_items';
const DEFAULT_CATEGORIES = ['Produce', 'Dairy & Proteins', 'Pantry'];

const toTitleCase = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase());

const QUICK_ADD_CATEGORIES = [
  { label: 'Vegetables', items: ['Carrot', 'Potato', 'Onion', 'Garlic', 'Tomato', 'Spinach', 'Cabbage', 'Broccoli', 'Cucumber', 'Capsicum', 'Celery', 'Mushroom', 'Corn', 'Pumpkin', 'Bean Sprouts'] },
  { label: 'Proteins',   items: ['Chicken', 'Beef', 'Pork', 'Lamb', 'Egg', 'Tofu', 'Tempeh', 'Tuna', 'Salmon', 'Shrimp', 'Sardine', 'Lentils', 'Chickpeas', 'Black Beans'] },
  { label: 'Dairy',      items: ['Milk', 'Butter', 'Cheese', 'Cheddar', 'Cream', 'Yoghurt', 'Sour Cream', 'Cream Cheese', 'Coconut Milk', 'Evaporated Milk'] },
  { label: 'Grains',     items: ['Rice', 'Pasta', 'Bread', 'Flour', 'Oats', 'Noodles', 'Couscous', 'Quinoa', 'Breadcrumbs', 'Cornstarch'] },
  { label: 'Condiments', items: ['Soy Sauce', 'Oyster Sauce', 'Fish Sauce', 'Chilli Sauce', 'Ketchup', 'Mayonnaise', 'Mustard', 'Vinegar', 'Sesame Oil', 'Honey', 'Sugar', 'Salt', 'Pepper', 'Cumin', 'Turmeric', 'Paprika'] },
];

// Collapsible section card. Defined outside the screen so it keeps its identity
// between renders; inside, every state change remounted it and snapped the
// horizontal recipe rows back to the first card.
function Panel({
  title, count, sub, expanded, onToggle, right, children,
}: {
  title: string; count?: number; sub: string; expanded: boolean; onToggle: () => void;
  right?: React.ReactNode; children: React.ReactNode;
}) {
  return (
  <View style={{ marginHorizontal: space.l, marginBottom: space.m, borderRadius: radius.card, borderWidth: 1, borderColor: color.hairline, backgroundColor: color.card, overflow: 'hidden' }}>
    <Pressable
      onPress={onToggle}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.l, paddingVertical: space.m, backgroundColor: pressed ? color.raised : 'transparent' })}
    >
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.s }}>
          <Text style={{ fontSize: 17, fontWeight: '600' }}>{title}</Text>
          {count !== undefined && count > 0 ? <Text mono style={{ fontSize: 13, color: color.textMuted }}>{count}</Text> : null}
        </View>
        <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }}>{sub}</Text>
      </View>
      {right}
      <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={icon.s} color={color.textMuted} />
    </Pressable>
    {expanded && children}
  </View>
);
}

export default function ShoppingListScreen({ navigation }: any) {
  // ── Shopping list ──────────────────────────────────────────
  const [items, setItems]             = useState<ShoppingItem[]>([]);
  const [newItem, setNewItem]         = useState('');
  const [newCategory, setNewCategory] = useState('Produce');
  const [showCatPicker, setShowCatPicker] = useState(false);

  // ── Pantry ─────────────────────────────────────────────────
  const [pantry, setPantry]               = useState<PantryItem[]>([]);
  // ids of shopping list items the user already has at home
  const [haveIds, setHaveIds]             = useState<Set<string>>(new Set());
  const [pantryExpanded, setPantryExpanded] = useState(true);

  // ── Ingredient search modal ────────────────────────────────
  const [searchModal, setSearchModal]         = useState(false);
  const [searchQuery, setSearchQuery]         = useState('');
  const [searchResults, setSearchResults]     = useState<string[]>([]);
  const [searchLoading, setSearchLoading]     = useState(false);
  const searchInputRef  = useRef<React.ComponentRef<typeof RNTextInput>>(null);
  const debounceRef     = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── Can Cook Now ───────────────────────────────────────────
  const [canCook, setCanCook]               = useState<CanCookItem[]>([]);
  const listRef = useRef<SectionList<ShoppingItem>>(null);
  // Summary shown after "Done shopping", with what to restore on Undo
  const [shopResult, setShopResult] = useState<null | {
    added: number; alreadyHad: number; canCook: number | null; newlyCookable: number | null;
    undo: { pantry: PantryItem[]; items: ShoppingItem[] };
  }>(null);
  const shopResultTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [canCookLoading, setCanCookLoading] = useState(false);
  const [canCookExpanded, setCanCookExpanded] = useState(true);

  // ── Suggestions ────────────────────────────────────────────
  const [suggestions, setSuggestions]               = useState<Suggestion[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [suggestionsExpanded, setSuggestionsExpanded] = useState(true);

  // ── Ingredients to buy (FR45–FR49) ─────────────────────────
  const [toBuy, setToBuy]               = useState<ToBuy[]>([]);
  const [toBuyLoading, setToBuyLoading] = useState(false);
  const [toBuyExpanded, setToBuyExpanded] = useState(true);
  const itemsRef = useRef<ShoppingItem[]>([]);
  itemsRef.current = items;

  // ── Quick Add ──────────────────────────────────────────────
  const [quickAddModal, setQuickAddModal]       = useState(false);
  const [quickAddCategory, setQuickAddCategory] = useState(QUICK_ADD_CATEGORIES[0]);
  const [quickAddChecked, setQuickAddChecked]   = useState<Set<string>>(new Set());
  // "Your usual": frequently used ingredients from the profile (FR18)
  const [usual, setUsual] = useState<string[]>([]);
  // Diet for the Pantry results (FR40). Starts as the diet saved on the
  // profile; changing it here applies to these results only, the profile
  // itself is not changed. A ref, so the fetch functions see the latest value.
  const [diets, setDiets] = useState<string[]>([]);
  const dietsRef = useRef<string[] | null>(null);
  const quickGroups = usual.length > 0
    ? [{ label: 'Your usual', items: usual.map(toTitleCase) }, ...QUICK_ADD_CATEGORIES]
    : QUICK_ADD_CATEGORIES;

  // ── Load on focus ──────────────────────────────────────────
  useFocusEffect(
    useCallback(() => {
      Promise.all([
        AsyncStorage.getItem(SHOPPING_KEY),
        AsyncStorage.getItem(PANTRY_KEY),
        AsyncStorage.getItem('user_profile'),
      ]).then(([shopRaw, pantryRaw, profileRaw]) => {
        setUsual(profileRaw ? (JSON.parse(profileRaw).usual ?? []) : []);
        if (dietsRef.current === null) {
          if (profileRaw) {
            const saved: string[] = JSON.parse(profileRaw).dietary ?? [];
            dietsRef.current = saved;
            setDiets(saved);
          } else {
            // Profile not cached on this phone yet: requests send no diet (the
            // server then uses the saved one) and the chips show it once loaded
            apiClient.get('/profile/me').then(r => {
              const saved: string[] = r.data?.dietary_preferences ?? [];
              dietsRef.current = saved;
              setDiets(saved);
            }).catch(() => {});
          }
        }
        const loadedItems:  ShoppingItem[] = shopRaw   ? JSON.parse(shopRaw)   : [];
        const loadedPantry: PantryItem[]   = pantryRaw ? JSON.parse(pantryRaw) : [];
        setItems(loadedItems);
        setPantry(loadedPantry);
        fetchCanCook(loadedPantry);
        fetchSuggestions(loadedPantry);
      });
    }, [])
  );

  // ── Ingredient search (debounced) ──────────────────────────
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!searchQuery.trim()) { setSearchResults([]); return; }

    debounceRef.current = setTimeout(async () => {
      setSearchLoading(true);
      try {
        const res = await apiClient.get('/recommendations/ingredients/search', {
          params: { q: searchQuery.trim() },
        });
        setSearchResults(res.data.ingredients ?? []);
      } catch { setSearchResults([]); }
      finally { setSearchLoading(false); }
    }, 300);

    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [searchQuery]);

  const openSearchModal = () => {
    setSearchQuery('');
    setSearchResults([]);
    setSearchModal(true);
    // auto-focus after modal animation
    setTimeout(() => searchInputRef.current?.focus(), 200);
  };

  const closeSearchModal = () => {
    setSearchModal(false);
    setSearchQuery('');
    setSearchResults([]);
  };

  const selectIngredient = (name: string) => {
    if (pantry.some(p => p.name.toLowerCase() === name.toLowerCase())) {
      closeSearchModal();
      return;
    }
    const updated = [...pantry, { id: Date.now().toString(), name }];
    closeSearchModal();
    savePantry(updated);
  };

  // ── Pantry helpers ─────────────────────────────────────────
  const refreshRecipeSections = (updated: PantryItem[]) => {
    fetchCanCook(updated);
    fetchSuggestions(updated);
  };

  const refreshRecipeSectionsDebounced = (updated: PantryItem[]) => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => refreshRecipeSections(updated), 1500);
  };

  const savePantry = (updated: PantryItem[], debounce = false) => {
    setPantry(updated);
    AsyncStorage.setItem(PANTRY_KEY, JSON.stringify(updated));
    debounce ? refreshRecipeSectionsDebounced(updated) : refreshRecipeSections(updated);
  };

  const removeFromPantry = (id: string) => savePantry(pantry.filter(p => p.id !== id));

  const clearPantry = () =>
    Alert.alert('Clear pantry', 'Remove every ingredient from your pantry?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: () => savePantry([]) },
    ]);

  // ── Can Cook Now ───────────────────────────────────────────
  const fetchCanCook = async (currentPantry: PantryItem[]): Promise<CanCookItem[] | null> => {
    if (currentPantry.length < 2) { setCanCook([]); return []; }
    setCanCookLoading(true);
    try {
      const res = await apiClient.post('/recipes/can-cook', {
        ingredients: currentPantry.map(p => p.name),
        dietary: dietsRef.current ?? undefined,
      });
      setCanCook(res.data);
      return res.data;
    } catch { setCanCook([]); return null; }
    finally { setCanCookLoading(false); }
  };

  // ── Suggestions ────────────────────────────────────────────
  const fetchSuggestions = async (currentPantry: PantryItem[]) => {
    fetchToBuy(currentPantry);
    if (currentPantry.length < 2) { setSuggestions([]); return; }
    setSuggestionsLoading(true);
    try {
      const res = await apiClient.post('/recipes/match', {
        ingredients: currentPantry.map(p => p.name),
        dietary: dietsRef.current ?? undefined,
      });
      setSuggestions(res.data);
    } catch { setSuggestions([]); }
    finally { setSuggestionsLoading(false); }
  };

  // Ranked by how many recipes each ingredient would unlock; respects the
  // diet chosen on this screen (the saved profile diet by default).
  const fetchToBuy = async (currentPantry: PantryItem[]) => {
    if (currentPantry.length < 2) { setToBuy([]); return; }
    setToBuyLoading(true);
    try {
      const res = await apiClient.post('/recipes/grocery-suggestions', {
        ingredients: currentPantry.map(p => p.name),
        shopping: itemsRef.current.map(i => i.name),
        dietary: dietsRef.current ?? undefined,
      });
      setToBuy(res.data);
    } catch { setToBuy([]); }
    finally { setToBuyLoading(false); }
  };

  const toggleDiet = (d: string) => {
    const next = diets.includes(d) ? diets.filter(x => x !== d) : [...diets, d];
    dietsRef.current = next;
    setDiets(next);
    refreshRecipeSections(pantry);
  };

  // ── Quick Add helpers ──────────────────────────────────────
  const openQuickAdd = (cat: typeof QUICK_ADD_CATEGORIES[0]) => {
    setQuickAddCategory(cat);
    setQuickAddChecked(new Set());
    setQuickAddModal(true);
  };

  const toggleQuickAddItem = (item: string) => {
    setQuickAddChecked(prev => {
      const next = new Set(prev);
      next.has(item) ? next.delete(item) : next.add(item);
      return next;
    });
  };

  const confirmQuickAdd = () => {
    const toAdd = [...quickAddChecked].filter(
      item => !pantry.some(p => p.name.toLowerCase() === item.toLowerCase())
    );
    if (toAdd.length > 0) {
      savePantry([...pantry, ...toAdd.map(name => ({ id: Date.now().toString() + name, name }))]);
    }
    setQuickAddModal(false);
  };

  // ── Shopping list helpers ──────────────────────────────────
  const saveList = (updated: ShoppingItem[]) => {
    setItems(updated);
    AsyncStorage.setItem(SHOPPING_KEY, JSON.stringify(updated));
  };

  const addToShoppingList = (ingredientName: string, category = 'Produce') => {
    if (items.some(i => i.name.toLowerCase() === ingredientName.toLowerCase())) {
      Alert.alert('Already in list', `"${ingredientName}" is already in your shopping list.`);
      return;
    }
    saveList([...items, { id: Date.now().toString(), name: toTitleCase(ingredientName), checked: false, category }]);
  };

  const addItem = () => {
    const name = newItem.trim();
    if (!name) return;
    saveList([...items, { id: Date.now().toString(), name, checked: false, category: newCategory }]);
    setNewItem('');
  };

  // A tick means "in my basket". Nothing reaches the pantry until Done shopping,
  // so ticking and unticking in the store is safe.
  const toggleItem = (id: string) =>
    saveList(items.map(i => i.id === id ? { ...i, checked: !i.checked } : i));

  const dismissShopResult = () => {
    if (shopResultTimer.current) clearTimeout(shopResultTimer.current);
    setShopResult(null);
  };

  // Move everything in the basket into the pantry. Unticked items (not bought,
  // or out of stock) stay on the list for the next trip.
  const doneShopping = async () => {
    const bought = items.filter(i => i.checked);
    if (bought.length === 0) return;
    const before = { pantry, items };
    const beforeCookable = new Set(canCook.map(r => r.id));

    const have = new Set(pantry.map(p => p.name.toLowerCase()));
    const toAdd: PantryItem[] = [];
    for (const b of bought) {
      const key = b.name.toLowerCase();
      if (have.has(key)) continue;
      have.add(key);
      toAdd.push({ id: `${Date.now()}-${b.id}`, name: b.name });
    }
    const nextPantry = [...pantry, ...toAdd];

    saveList(items.filter(i => !i.checked));
    setPantry(nextPantry);
    AsyncStorage.setItem(PANTRY_KEY, JSON.stringify(nextPantry));
    setPantryExpanded(true);
    setCanCookExpanded(true);
    listRef.current?.getScrollResponder()?.scrollTo({ y: 0, animated: true });

    fetchSuggestions(nextPantry);
    const cookable = await fetchCanCook(nextPantry);

    if (shopResultTimer.current) clearTimeout(shopResultTimer.current);
    setShopResult({
      added: toAdd.length,
      alreadyHad: bought.length - toAdd.length,
      canCook: cookable ? cookable.length : null,
      newlyCookable: cookable ? cookable.filter(r => !beforeCookable.has(r.id)).length : null,
      undo: before,
    });
    shopResultTimer.current = setTimeout(() => setShopResult(null), 10000);
  };

  const undoShopping = () => {
    if (!shopResult) return;
    const { pantry: p, items: i } = shopResult.undo;
    dismissShopResult();
    saveList(i);
    savePantry(p);
  };
  const removeItem  = (id: string) => saveList(items.filter(i => i.id !== id));

  const clearCompleted = () =>
    Alert.alert('Clear completed', 'Remove all checked items?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: () => saveList(items.filter(i => !i.checked)) },
    ]);

  const clearAll = () =>
    Alert.alert('Clear all', 'Remove every item from your shopping list?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear all', style: 'destructive', onPress: () => saveList([]) },
    ]);

  const remaining = items.filter(i => !i.checked).length;
  const inBasket  = items.length - remaining;
  const haveOnList = items.filter(i => !i.checked && haveIds.has(i.id));

  // Re-check the list against the pantry whenever either changes. Uses the
  // server's ingredient matching ("2 tbsp oyster sauce" on the list vs
  // "oyster sauce" at home); falls back to exact names if offline.
  useEffect(() => {
    if (items.length === 0 || pantry.length === 0) { setHaveIds(new Set()); return; }
    const t = setTimeout(async () => {
      const names = items.map(i => i.name);
      try {
        const res = await apiClient.post('/recipes/ingredient-status', {
          lines: names, pantry: pantry.map(p => p.name), shopping: [],
        });
        const status: { at_home: boolean }[] = res.data;
        setHaveIds(new Set(items.filter((_, idx) => status[idx]?.at_home).map(i => i.id)));
      } catch {
        const have = new Set(pantry.map(p => p.name.toLowerCase()));
        setHaveIds(new Set(items.filter(i => have.has(i.name.toLowerCase())).map(i => i.id)));
      }
    }, 400);
    return () => clearTimeout(t);
  }, [items, pantry]);

  const removeHaveItems = () => {
    const drop = new Set(haveOnList.map(i => i.id));
    saveList(items.filter(i => !drop.has(i.id)));
  };
  const sections  = [...new Set(items.map(i => i.category))].map(cat => ({
    title: cat,
    data:  items.filter(i => i.category === cat),
  }));

  const openRecipe = (recipeId: number) => navigation.navigate('RecipeDetail', { recipeId });

  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

  const chipStyle = (on = false) => ({
    height: 32, paddingHorizontal: space.m, borderRadius: 8, justifyContent: 'center' as const,
    backgroundColor: on ? color.accentTint : color.card,
    borderWidth: 1, borderColor: on ? color.accent : color.hairlineStrong,
  });

  // ── List header (pantry + recipe matches) ─────────────────
  const ListHeader = (
    <View>
      {/* Pantry */}
      <Panel
        title="At home"
        count={pantry.length}
        sub={pantry.length === 0 ? 'Add what’s in your kitchen to see what you can cook' : 'Your pantry, used to match recipes'}
        expanded={pantryExpanded}
        onToggle={() => setPantryExpanded(e => !e)}
        right={pantry.length > 0 ? (
          <Pressable onPress={clearPantry} hitSlop={8}>
            <Text style={{ fontSize: 13, color: color.negative }}>Clear</Text>
          </Pressable>
        ) : null}
      >
        <View style={{ paddingHorizontal: space.l, paddingBottom: space.l }}>
          {pantry.length > 0 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginBottom: space.m }}>
              {pantry.map(p => (
                <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, height: 32, backgroundColor: color.raised, borderRadius: 8, paddingLeft: space.m, paddingRight: space.xs }}>
                  <Text style={{ fontSize: 14 }}>{toTitleCase(p.name)}</Text>
                  <Pressable onPress={() => removeFromPantry(p.id)} hitSlop={8} accessibilityLabel={`Remove ${p.name}`} style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="close" size={14} color={color.textMuted} />
                  </Pressable>
                </View>
              ))}
            </View>
          )}

          <Pressable
            onPress={openSearchModal}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.s, height: 44, borderRadius: radius.control, paddingHorizontal: space.m, backgroundColor: pressed ? color.sunken : color.raised })}
          >
            <Ionicons name="search-outline" size={icon.s} color={color.textMuted} />
            <Text style={{ fontSize: 15, color: color.textMuted, flex: 1 }}>Add an ingredient</Text>
          </Pressable>

          <Text style={{ fontSize: 13, color: color.textMuted, marginTop: space.l, marginBottom: space.s }}>Quick add</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s }}>
            {quickGroups.map(cat => (
              <Pressable key={cat.label} onPress={() => openQuickAdd(cat)} style={chipStyle()}>
                <Text style={{ fontSize: 14, color: color.textSecondary }}>{cat.label}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Panel>

      {/* FR41 / UC-14: recipes appear automatically from 2 ingredients (no
          button to press); with only 1, say so instead of showing nothing */}
      {pantry.length === 1 && (
        <View style={{ marginHorizontal: space.l, marginBottom: space.m, padding: space.l, borderRadius: radius.card, backgroundColor: color.card, borderWidth: 1, borderColor: color.hairline, flexDirection: 'row', gap: space.m, alignItems: 'center' }}>
          <Ionicons name="add-circle-outline" size={icon.l} color={color.accent} />
          <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, color: color.textSecondary }}>
            Add one more ingredient to see recipes you can cook and what to buy.
          </Text>
        </View>
      )}

      {/* Diet for these results (FR40) */}
      {pantry.length >= 2 && (
        <View style={{ marginHorizontal: space.l, marginBottom: space.m }}>
          <Text style={{ fontSize: 13, color: color.textMuted, marginBottom: space.s }}>
            Diet for these results{diets.length === 0 ? ' · none' : ''}
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s }}>
            {DIET_OPTIONS.map(d => {
              const on = diets.includes(d);
              return (
                <Pressable
                  key={d}
                  onPress={() => toggleDiet(d)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${d} diet`}
                  style={{
                    height: 32, paddingHorizontal: space.m, borderRadius: 8, justifyContent: 'center',
                    backgroundColor: on ? color.accentTint : color.raised,
                    borderWidth: 1, borderColor: on ? color.accent : 'transparent',
                  }}
                >
                  <Text style={{ fontSize: 14, color: on ? color.accent : color.textSecondary }}>{d}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}

      {/* Can Cook Now */}
      {(canCookLoading || canCook.length > 0) && (
        <Panel
          title="Can cook now"
          count={canCookLoading ? undefined : canCook.length}
          sub={canCookLoading ? 'Checking your pantry' : 'You have every ingredient'}
          expanded={canCookExpanded}
          onToggle={() => setCanCookExpanded(e => !e)}
        >
          {canCookLoading ? (
            <View style={{ paddingVertical: space.xxl, alignItems: 'center' }}>
              <ActivityIndicator color={color.textMuted} />
            </View>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled contentContainerStyle={{ paddingHorizontal: space.l, paddingBottom: space.l, gap: space.m }}>
              {canCook.map(item => (
                <Pressable
                  key={item.id}
                  onPress={() => openRecipe(item.id)}
                  accessibilityLabel={`Open ${item.title}`}
                  style={({ pressed }) => ({ width: 160, opacity: pressed ? 0.8 : 1 })}
                >
                  <View style={{ borderRadius: 10, overflow: 'hidden', backgroundColor: color.raised }}>
                    {item.image_url
                      ? <Image source={{ uri: item.image_url }} style={{ width: 160, aspectRatio: 4 / 3 }} resizeMode="cover" />
                      : <View style={{ width: 160, aspectRatio: 4 / 3 }} />}
                  </View>
                  <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', marginTop: space.s }} numberOfLines={2}>{item.title}</Text>
                  <Text mono style={{ fontSize: 12, color: color.positive, marginTop: 2 }}>
                    All {item.ingredient_count} at home
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </Panel>
      )}

      {/* Almost ready */}
      {(suggestionsLoading || suggestions.length > 0) && (
        <Panel
          title="Almost ready"
          count={suggestionsLoading ? undefined : suggestions.length}
          sub={suggestionsLoading ? 'Checking recipes' : 'One to three ingredients short'}
          expanded={suggestionsExpanded}
          onToggle={() => setSuggestionsExpanded(e => !e)}
        >
          {suggestionsLoading ? (
            <View style={{ paddingVertical: space.xxl, alignItems: 'center' }}>
              <ActivityIndicator color={color.textMuted} />
            </View>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled contentContainerStyle={{ paddingHorizontal: space.l, paddingBottom: space.l, gap: space.m }}>
              {suggestions.map(s => (
                <View key={s.id} style={{ width: 220, borderRadius: radius.control, padding: space.m, backgroundColor: color.bg, borderWidth: 1, borderColor: color.hairline }}>
                  <Pressable
                    onPress={() => openRecipe(s.id)}
                    accessibilityLabel={`Open ${s.title}`}
                    style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, marginBottom: space.s })}
                  >
                    <Text mono style={{ fontSize: 12, color: color.textSecondary }}>
                      {s.missing_count} missing{s.match_percent != null ? ` · ${s.match_percent}% at home` : ''}{s.cuisine ? ` · ${s.cuisine}` : ''}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.xs, marginTop: space.xs }}>
                      <Text style={{ flex: 1, fontSize: 15, lineHeight: 20, fontWeight: '500' }} numberOfLines={2}>{s.title}</Text>
                      <Ionicons name="chevron-forward" size={icon.s} color={color.textMuted} style={{ marginTop: 2 }} />
                    </View>
                  </Pressable>
                  {s.missing_ingredients.map((ing, idx) => {
                    const inList   = items.some(i => i.name.toLowerCase() === ing.toLowerCase());
                    const inPantry = pantry.some(p => p.name.toLowerCase() === ing.toLowerCase());
                    const done     = inList || inPantry;
                    return (
                      <Pressable
                        key={idx}
                        onPress={() => addToShoppingList(ing)}
                        disabled={done}
                        accessibilityLabel={done ? `${ing} already added` : `Add ${ing} to shopping list`}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: 40, borderTopWidth: 1, borderTopColor: color.hairline }}
                      >
                        <Text style={{ flex: 1, fontSize: 14, color: done ? color.textMuted : color.text }} numberOfLines={1}>{toTitleCase(ing)}</Text>
                        {done ? (
                          <Text style={{ fontSize: 12, color: color.textMuted }}>{inPantry ? 'At home' : 'On list'}</Text>
                        ) : (
                          <View style={{ width: 28, height: 28, borderRadius: 8, backgroundColor: color.accentTint, alignItems: 'center', justifyContent: 'center' }}>
                            <Ionicons name="add" size={icon.s} color={color.accent} />
                          </View>
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </ScrollView>
          )}
        </Panel>
      )}

      {/* Nothing matches the pantry (FR44) */}
      {pantry.length >= 2 && !canCookLoading && !suggestionsLoading && canCook.length === 0 && suggestions.length === 0 && (
        <View style={{ marginHorizontal: space.l, marginBottom: space.m, padding: space.l, borderRadius: radius.card, borderWidth: 1, borderColor: color.hairline, backgroundColor: color.card }}>
          <Text style={{ fontSize: 15, fontWeight: '500' }}>No recipes match your pantry yet</Text>
          <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }}>Add a few more ingredients, or buy one from the list below</Text>
        </View>
      )}

      {/* Ingredients to buy */}
      {pantry.length >= 2 && (
        <Panel
          title="Ingredients to buy"
          count={toBuyLoading ? undefined : toBuy.length}
          sub={toBuyLoading ? 'Checking recipes' : 'Ranked by how many recipes each one unlocks'}
          expanded={toBuyExpanded}
          onToggle={() => setToBuyExpanded(e => !e)}
        >
          {toBuyLoading ? (
            <View style={{ paddingVertical: space.xxl, alignItems: 'center' }}>
              <ActivityIndicator color={color.textMuted} />
            </View>
          ) : toBuy.length === 0 ? (
            <Text style={{ fontSize: 14, color: color.textMuted, paddingHorizontal: space.l, paddingBottom: space.l }}>
              No ingredient would unlock a new recipe yet. Add more to your pantry.
            </Text>
          ) : (
            <View style={{ paddingHorizontal: space.l, paddingBottom: space.s }}>
              {toBuy.map(g => {
                const onList = g.on_list || items.some(i => i.name.toLowerCase() === g.name.toLowerCase());
                return (
                  <View key={g.name} style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: 56, paddingVertical: space.s, borderTopWidth: 1, borderTopColor: color.hairline }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 15, fontWeight: '500' }} numberOfLines={1}>{toTitleCase(g.name)}</Text>
                      <Text style={{ fontSize: 12, color: color.textMuted, marginTop: 2 }} numberOfLines={1}>
                        {g.category}
                        {g.unlocks > 0
                          ? ` · unlocks ${g.unlocks} recipe${g.unlocks > 1 ? 's' : ''}`
                          : ` · ${g.closer} recipes one step closer`}
                        {g.recipes.length > 0 ? ` · ${g.recipes[0].title}` : ''}
                      </Text>
                    </View>
                    {onList ? (
                      <Text style={{ fontSize: 12, color: color.textMuted }}>On list</Text>
                    ) : (
                      <Pressable
                        onPress={() => addToShoppingList(g.name, g.category)}
                        accessibilityLabel={`Add ${g.name} to shopping list`}
                        hitSlop={6}
                        style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: color.accentTint, alignItems: 'center', justifyContent: 'center' }}
                      >
                        <Ionicons name="add" size={icon.s} color={color.accent} />
                      </Pressable>
                    )}
                  </View>
                );
              })}
            </View>
          )}
        </Panel>
      )}

      {haveOnList.length > 0 && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, marginHorizontal: space.l, marginTop: space.xl, padding: space.m, borderRadius: radius.control, backgroundColor: color.positiveTint }}>
          <Ionicons name="home-outline" size={icon.m} color={color.positive} />
          <Text style={{ flex: 1, fontSize: 14, color: color.text }}>
            <Text mono style={{ fontSize: 14, fontWeight: '500' }}>{haveOnList.length}</Text>
            {haveOnList.length === 1 ? ' item on your list is' : ' items on your list are'} already at home
          </Text>
          <Pressable onPress={removeHaveItems} hitSlop={8}>
            <Text style={{ fontSize: 14, fontWeight: '500', color: color.positive }}>Remove</Text>
          </Pressable>
        </View>
      )}

      {/* Shopping list heading */}
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingHorizontal: space.l, marginTop: space.xxl }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.s }}>
          <Text style={{ fontSize: 20, lineHeight: 26, fontWeight: '600' }}>Shopping list</Text>
          <Text mono style={{ fontSize: 13, color: color.textMuted }}>
            {remaining} to buy{inBasket > 0 ? ` · ${inBasket} in basket` : ''}
          </Text>
        </View>
        <Pressable onPress={clearAll} disabled={items.length === 0} hitSlop={8}>
          <Text style={{ fontSize: 13, color: items.length === 0 ? color.textDisabled : color.negative }}>Clear all</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={80}>

        <View style={{ paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: space.l }}>
          <Text style={{ fontSize: 28, lineHeight: 34, fontWeight: '500' }}>Pantry</Text>
          <Text style={{ fontSize: 13, color: color.textSecondary, marginTop: 2 }}>What you have, what you can cook and what to buy</Text>
        </View>

        <SectionList
          ref={listRef}
          sections={sections}
          keyExtractor={item => item.id}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: space.l }}
          ListHeaderComponent={ListHeader}
          ListEmptyComponent={<Empty icon="basket-outline" title="Your shopping list is empty" body="Add items below or from a recipe’s ingredients" />}
          renderSectionHeader={({ section }) => (
            <Text style={{ fontSize: 13, color: color.textMuted, marginTop: space.l, marginBottom: space.xs, paddingHorizontal: space.l }}>
              {section.title}
            </Text>
          )}
          stickySectionHeadersEnabled={false}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => toggleItem(item.id)}
              style={({ pressed }) => ({
                flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: 48,
                paddingLeft: space.l, paddingRight: space.xs, backgroundColor: pressed ? color.raised : 'transparent',
              })}
            >
              <Check on={item.checked} />
              <Text style={{ flex: 1, fontSize: 15, color: item.checked || haveIds.has(item.id) ? color.textMuted : color.text, textDecorationLine: item.checked ? 'line-through' : 'none' }}>
                {cap(item.name)}
              </Text>
              {!item.checked && haveIds.has(item.id) && (
                <Text style={{ fontSize: 12, color: color.positive }}>At home</Text>
              )}
              <Pressable onPress={() => removeItem(item.id)} accessibilityLabel={`Remove ${item.name}`} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="close" size={icon.s} color={color.textMuted} />
              </Pressable>
            </Pressable>
          )}
        />

        {/* After shopping: what changed, with undo */}
        {shopResult && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, marginHorizontal: space.l, marginBottom: space.s, padding: space.m, borderRadius: radius.control, backgroundColor: color.text }}>
            <Ionicons name="checkmark-circle" size={icon.m} color={color.onAccent} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 14, fontWeight: '500', color: color.onAccent }}>
                {shopResult.added > 0
                  ? `Added ${shopResult.added} ${shopResult.added === 1 ? 'item' : 'items'} to your pantry`
                  : 'Everything was already at home'}
              </Text>
              {shopResult.canCook !== null && (
                <Text style={{ fontSize: 13, color: color.onAccent, opacity: 0.8, marginTop: 2 }}>
                  {shopResult.canCook === 0
                    ? 'Nothing fully cookable yet. Check Almost ready above'
                    : `You can cook ${shopResult.canCook} ${shopResult.canCook === 1 ? 'recipe' : 'recipes'} now${shopResult.newlyCookable ? `, ${shopResult.newlyCookable} new` : ''}`}
                </Text>
              )}
            </View>
            <Pressable onPress={undoShopping} hitSlop={8} accessibilityLabel="Undo">
              <Text style={{ fontSize: 14, fontWeight: '600', color: color.ember }}>Undo</Text>
            </Pressable>
          </View>
        )}

        {/* While shopping: move what's in the basket into the pantry */}
        {inBasket > 0 && !shopResult && (
          <View style={{ paddingHorizontal: space.l, paddingBottom: space.s }}>
            <Button
              title={`Done shopping · add ${inBasket} to pantry`}
              icon="bag-check-outline"
              onPress={doneShopping}
            />
          </View>
        )}

        {/* Add to shopping list */}
        <View style={{ borderTopWidth: 1, borderTopColor: color.hairline, backgroundColor: color.card, paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: space.m }}>
          <Pressable onPress={() => setShowCatPicker(!showCatPicker)} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, height: 32, alignSelf: 'flex-start' }}>
            <Text style={{ fontSize: 13, color: color.textMuted }}>Category</Text>
            <Text style={{ fontSize: 13, fontWeight: '500', color: color.text }}>{newCategory}</Text>
            <Ionicons name={showCatPicker ? 'chevron-up' : 'chevron-down'} size={12} color={color.textMuted} />
          </Pressable>

          {showCatPicker && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginBottom: space.s }}>
              {DEFAULT_CATEGORIES.map(cat => (
                <Pressable key={cat} onPress={() => { setNewCategory(cat); setShowCatPicker(false); }} style={chipStyle(newCategory === cat)}>
                  <Text style={{ fontSize: 14, color: newCategory === cat ? color.accent : color.textSecondary }}>{cat}</Text>
                </Pressable>
              ))}
            </View>
          )}

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
            <TextInput
              value={newItem}
              onChangeText={setNewItem}
              onSubmitEditing={addItem}
              placeholder="Add an item"
              returnKeyType="done"
              style={{ flex: 1, height: 44, backgroundColor: color.raised, borderRadius: radius.control, paddingHorizontal: space.m, fontSize: 15 }}
            />
            <Pressable
              onPress={addItem}
              accessibilityLabel="Add item"
              style={({ pressed }) => ({ width: 44, height: 44, borderRadius: radius.control, backgroundColor: pressed ? color.accentPressed : color.accent, alignItems: 'center', justifyContent: 'center' })}
            >
              <Ionicons name="add" size={icon.l} color={color.onAccent} />
            </Pressable>
          </View>
        </View>

      </KeyboardAvoidingView>

      {/* Quick add */}
      <Modal visible={quickAddModal} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setQuickAddModal(false)}>
        <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: color.bg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 56, paddingHorizontal: space.l, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
            <Text style={{ fontSize: 17, fontWeight: '600' }}>Quick add</Text>
            <Pressable onPress={() => setQuickAddModal(false)} hitSlop={8} accessibilityLabel="Close">
              <Ionicons name="close" size={icon.l} color={color.textSecondary} />
            </Pressable>
          </View>

          <Text style={{ paddingHorizontal: space.l, paddingTop: space.l, paddingBottom: space.m, fontSize: 15, color: color.textSecondary }}>
            Tick what you already have at home
          </Text>

          <View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.l, gap: space.s }}>
              {quickGroups.map(cat => {
                const on = quickAddCategory.label === cat.label;
                return (
                  <Pressable key={cat.label} onPress={() => { setQuickAddCategory(cat); setQuickAddChecked(new Set()); }} style={chipStyle(on)}>
                    <Text style={{ fontSize: 14, color: on ? color.accent : color.textSecondary }}>{cat.label}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <FlatList
            data={quickAddCategory.items}
            keyExtractor={item => item}
            contentContainerStyle={{ paddingTop: space.s, paddingBottom: space.l }}
            renderItem={({ item, index }) => {
              const inPantry  = pantry.some(p => p.name.toLowerCase() === item.toLowerCase());
              const isChecked = quickAddChecked.has(item);
              return (
                <Pressable
                  onPress={() => !inPantry && toggleQuickAddItem(item)}
                  disabled={inPantry}
                  style={({ pressed }) => ({
                    flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: 48, paddingHorizontal: space.l,
                    borderTopWidth: index === 0 ? 0 : 1, borderTopColor: color.hairline,
                    backgroundColor: pressed ? color.raised : 'transparent',
                  })}
                >
                  {inPantry ? <Ionicons name="checkmark" size={18} color={color.positive} style={{ width: 20 }} /> : <Check on={isChecked} />}
                  <Text style={{ flex: 1, fontSize: 15, color: inPantry ? color.textMuted : color.text }}>{item}</Text>
                  {inPantry && <Text style={{ fontSize: 13, color: color.positive }}>At home</Text>}
                </Pressable>
              );
            }}
          />

          <View style={{ padding: space.l, borderTopWidth: 1, borderTopColor: color.hairline, backgroundColor: color.card }}>
            <Button
              title={quickAddChecked.size === 0 ? 'Tick ingredients to add' : `Add ${quickAddChecked.size} to pantry`}
              disabled={quickAddChecked.size === 0}
              onPress={confirmQuickAdd}
            />
          </View>
        </SafeAreaView>
      </Modal>

      {/* Ingredient search */}
      <Modal visible={searchModal} animationType="slide" presentationStyle="pageSheet" onRequestClose={closeSearchModal}>
        <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 56, paddingHorizontal: space.l, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
            <Text style={{ fontSize: 17, fontWeight: '600' }}>Add to pantry</Text>
            <Pressable onPress={closeSearchModal} hitSlop={8} accessibilityLabel="Close">
              <Ionicons name="close" size={icon.l} color={color.textSecondary} />
            </Pressable>
          </View>

          <View style={{ padding: space.l }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, height: 44, backgroundColor: color.raised, borderRadius: radius.control, paddingHorizontal: space.m }}>
              <Ionicons name="search-outline" size={18} color={color.textMuted} />
              <TextInput
                ref={searchInputRef}
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Ingredient, in English or Malay"
                autoCapitalize="none"
                autoCorrect={false}
                style={{ flex: 1, fontSize: 15, height: 44 }}
              />
              {searchQuery.length > 0 && (
                <Pressable onPress={() => setSearchQuery('')} hitSlop={8} accessibilityLabel="Clear search">
                  <Ionicons name="close-circle" size={18} color={color.textMuted} />
                </Pressable>
              )}
            </View>
          </View>

          {searchLoading ? (
            <View style={{ flex: 1, alignItems: 'center', paddingTop: space.huge }}>
              <ActivityIndicator color={color.textMuted} />
            </View>
          ) : searchQuery.trim().length === 0 ? (
            <Empty icon="leaf-outline" title="Search ingredients" body="Try santan, bawang or chicken" />
          ) : searchResults.length === 0 ? (
            <Empty icon="search-outline" title="No matches" body="Only ingredients that appear in recipes can be added" />
          ) : (
            <FlatList
              data={searchResults}
              keyExtractor={item => item}
              keyboardShouldPersistTaps="always"
              contentContainerStyle={{ paddingBottom: space.xxl }}
              renderItem={({ item, index }) => {
                const alreadyAdded = pantry.some(p => p.name.toLowerCase() === item.toLowerCase());
                return (
                  <Pressable
                    onPress={() => selectIngredient(item)}
                    disabled={alreadyAdded}
                    style={({ pressed }) => ({
                      flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: 52, paddingHorizontal: space.l,
                      borderTopWidth: index === 0 ? 0 : 1, borderTopColor: color.hairline,
                      backgroundColor: pressed ? color.raised : 'transparent',
                    })}
                  >
                    <Text style={{ flex: 1, fontSize: 15, color: alreadyAdded ? color.textMuted : color.text }}>{cap(item)}</Text>
                    {alreadyAdded ? (
                      <Text style={{ fontSize: 13, color: color.positive }}>At home</Text>
                    ) : (
                      <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: color.accentTint, alignItems: 'center', justifyContent: 'center' }}>
                        <Ionicons name="add" size={18} color={color.accent} />
                      </View>
                    )}
                  </Pressable>
                );
              }}
            />
          )}
        </SafeAreaView>
      </Modal>

    </SafeAreaView>
  );
}
