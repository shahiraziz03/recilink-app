import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import {
  View, FlatList, ActivityIndicator, Image, Alert, RefreshControl, useWindowDimensions, ScrollView, Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { userStorage } from '../userStorage';
import apiClient from '../api/apiClient';
import { Text, TextInput, Avatar, Empty, Pressable } from '../ui';
import { color, space, radius, icon } from '../theme';
import { DIET_OPTIONS } from '../diets';

// Recipe cards never get narrower than this; wider screens fit more columns.
// A phone gets one full-width card per row, a tablet or landscape phone gets 2-4.
const MIN_CARD_W = 300;

type User = { id: number; username: string; email: string };
type Recipe = {
  id: number;
  title: string;
  cuisine: string | null;
  difficulty: string | null;
  prep_time: number | null;
  cook_time: number | null;
  image_url: string | null;
  saves_count: number;
  comments_count: number;
};

// Streak card — defined OUTSIDE HomeScreen so its reference is stable and
// ListHeaderComponent never remounts it unexpectedly.
const StreakSection = React.memo(function StreakSection({
  streak, checkedInToday, streakLoading, onCheckin,
}: {
  streak: number;
  checkedInToday: boolean;
  streakLoading: boolean;
  onCheckin: () => void;
}) {
  const windowStart = Math.floor(Math.max(streak - 1, 0) / 5) * 5 + 1;
  return (
    <View>
      <View style={{
        marginHorizontal: space.l, marginBottom: space.xxxl, padding: space.l,
        backgroundColor: color.card, borderRadius: radius.card, borderWidth: 1, borderColor: color.hairline,
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <View>
            <Text style={{ fontSize: 13, color: color.textSecondary }}>Cooking streak</Text>
            <Text mono style={{ fontSize: 28, lineHeight: 34, fontWeight: '500', marginTop: space.xs }}>
              {streak} {streak === 1 ? 'day' : 'days'}
            </Text>
          </View>
          {checkedInToday ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, height: 36 }}>
              <Ionicons name="checkmark" size={icon.s} color={color.positive} />
              <Text style={{ fontSize: 13, color: color.positive }}>Checked in today</Text>
            </View>
          ) : (
            <Pressable
              onPress={onCheckin}
              disabled={streakLoading}
              style={({ pressed }) => ({
                height: 36, paddingHorizontal: space.l, borderRadius: radius.control,
                alignItems: 'center', justifyContent: 'center',
                backgroundColor: pressed ? color.accentPressed : color.accent,
                transform: [{ scale: pressed ? 0.98 : 1 }],
              })}
            >
              {streakLoading
                ? <ActivityIndicator size="small" color={color.onAccent} />
                : <Text style={{ fontSize: 14, fontWeight: '500', color: color.onAccent }}>Check in</Text>}
            </Pressable>
          )}
        </View>
        {/* Five-day window: one mark per day, filled once cooked */}
        <View style={{ flexDirection: 'row', gap: space.xs, marginTop: space.l }}>
          {[0, 1, 2, 3, 4].map((i) => {
            const dayNum = windowStart + i;
            const filled = dayNum <= streak;
            return (
              <View key={i} style={{ flex: 1 }}>
                <View style={{ height: 6, borderRadius: 3, backgroundColor: filled ? color.ember : color.sunken }} />
                <Text mono style={{ fontSize: 12, color: filled ? color.textSecondary : color.textMuted, marginTop: space.s }}>
                  Day {dayNum}
                </Text>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
});

// ── Personalised rows ───────────────────────────────────────────────────────
const PANTRY_KEY  = 'pantry_items';
const RECENT_KEY  = 'recent_searches';

// Browse filters (FR21). Cuisine values match the cleaned recipe data.
const CUISINES = ['Malaysian', 'Western', 'Thai', 'Chinese', 'Japanese & Korean', 'Indian', 'Indonesian', 'Middle Eastern'];
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const TIMES = [15, 30, 60];
const TAGS = ['quick', 'spicy', 'dessert', 'noodles', 'grilled', 'fried', 'vegetarian', 'raya', 'ramadan'];
type Filters = { cuisine: string | null; difficulty: string | null; maxTime: number | null; tag: string | null; diet: string | null };
const NO_FILTERS: Filters = { cuisine: null, difficulty: null, maxTime: null, tag: null, diet: null };
const RECENT_MAX  = 5;

type RowItem = { id: number; title: string; image_url: string | null; label: string; good?: boolean };

// One horizontal row of small recipe cards with a title that says WHY these
// recipes are shown (the "reason" is the point: the feed is explainable).
const RecipeRow = React.memo(function RecipeRow({
  title, reason, items, loading, onOpen,
}: {
  title: string; reason: string; items: RowItem[]; loading: boolean; onOpen: (id: number) => void;
}) {
  if (!loading && items.length === 0) return null;
  return (
    <View style={{ marginBottom: space.xxxl }}>
      <View style={{ paddingHorizontal: space.l, marginBottom: space.m }}>
        <Text style={{ fontSize: 20, lineHeight: 26, fontWeight: '600' }}>{title}</Text>
        <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }}>{reason}</Text>
      </View>
      {loading && items.length === 0 ? (
        <View style={{ height: 120, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={color.textMuted} />
        </View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.l, gap: space.m }}>
          {items.map(item => (
            <Pressable
              key={item.id}
              onPress={() => onOpen(item.id)}
              accessibilityLabel={`Open ${item.title}`}
              style={({ pressed }) => ({ width: 160, opacity: pressed ? 0.8 : 1 })}
            >
              <View style={{ borderRadius: 10, overflow: 'hidden', backgroundColor: color.raised }}>
                {item.image_url
                  ? <Image source={{ uri: item.image_url }} style={{ width: 160, aspectRatio: 4 / 3 }} resizeMode="cover" />
                  : <View style={{ width: 160, aspectRatio: 4 / 3 }} />}
              </View>
              <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '500', marginTop: space.s }} numberOfLines={2}>{item.title}</Text>
              <Text mono style={{ fontSize: 12, color: item.good ? color.positive : color.textMuted, marginTop: 2 }}>{item.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
});

export default function HomeScreen({ navigation }: any) {
  const [user, setUser] = useState<User | null>(null);
  const [streak, setStreak] = useState(0);
  const [checkedInToday, setCheckedInToday] = useState(false);
  const [streakLoading, setStreakLoading] = useState(false);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const { width: windowW } = useWindowDimensions();
  const [listW, setListW] = useState(0);
  const gridW = (listW || windowW) - space.l * 2;
  const cols = Math.max(1, Math.floor((gridW + space.m) / (MIN_CARD_W + space.m)));
  const cardW = Math.floor((gridW - space.m * (cols - 1)) / cols);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  // `search` is what's typed; `query` is what we actually search for, set
  // 350 ms after typing stops so we don't fire a request per keystroke.
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const filterCount = Object.values(filters).filter(v => v !== null).length;
  const [query, setQuery] = useState('');
  const filtered = !!query || filterCount > 0;
  const [loadError, setLoadError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const requestIdRef = useRef(0); // ignore responses from superseded searches

  // Personalised rows above "All recipes"
  const [pantryCount, setPantryCount] = useState<number | null>(null);
  const [cookRow, setCookRow]         = useState<RowItem[]>([]);
  const [cookLoading, setCookLoading] = useState(false);
  const [lastSearch, setLastSearch]   = useState<string | null>(null);
  const [searchRow, setSearchRow]     = useState<RowItem[]>([]);
  const [searchRowLoading, setSearchRowLoading] = useState(false);

  // Stable refs so callbacks don't need these as deps
  const pageRef = useRef(1);
  const hasMoreRef = useRef(true);
  const loadingMoreRef = useRef(false);
  // Streak ref keeps listHeader stable so FlatList never remounts the header
  const streakDataRef = useRef({ streak: 0, checkedInToday: false, streakLoading: false });
  const handleCheckinRef = useRef<() => void>(() => {});

  useFocusEffect(
    useCallback(() => {
      loadUser();
      loadStreak();
      loadForYou();
    }, [])
  );

  // "Cook with what you have": recipes fully covered by the pantry first, then
  // the ones only 1–3 ingredients short. Same matching as the Pantry page.
  // "Because you searched": the most recent search that found something.
  const loadForYou = async () => {
    const [rawPantry, rawRecent] = await Promise.all([
      userStorage.getItem(PANTRY_KEY), userStorage.getItem(RECENT_KEY),
    ]);
    const pantry: { name: string }[] = rawPantry ? JSON.parse(rawPantry) : [];
    const recent: string[] = rawRecent ? JSON.parse(rawRecent) : [];
    setPantryCount(pantry.length);

    if (pantry.length >= 2) {
      setCookLoading(true);
      const body = { ingredients: pantry.map(p => p.name) };
      Promise.all([
        apiClient.post('/recipes/can-cook', body).then(r => r.data).catch(() => []),
        apiClient.post('/recipes/match', body).then(r => r.data).catch(() => []),
      ]).then(([can, almost]) => {
        const rows: RowItem[] = [
          ...can.map((r: any) => ({ id: r.id, title: r.title, image_url: r.image_url, label: 'All at home', good: true })),
          ...almost.map((r: any) => ({ id: r.id, title: r.title, image_url: r.image_url, label: `${r.missing_count} missing` })),
        ];
        const seen = new Set<number>();
        setCookRow(rows.filter(r => !seen.has(r.id) && seen.add(r.id)).slice(0, 12));
      }).finally(() => setCookLoading(false));
    } else {
      setCookRow([]);
    }

    const term = recent[0] ?? null;
    setLastSearch(term);
    if (term) {
      setSearchRowLoading(true);
      apiClient.get('/recipes/search', { params: { q: term, dataset_only: false, limit: 10 } })
        .then(r => setSearchRow((r.data as Recipe[]).slice(0, 10).map(x => ({
          id: x.id, title: x.title, image_url: x.image_url,
          label: x.cuisine ?? `${(x.prep_time ?? 0) + (x.cook_time ?? 0) || '–'} min`,
        }))))
        .catch(() => setSearchRow([]))
        .finally(() => setSearchRowLoading(false));
    } else {
      setSearchRow([]);
    }
  };

  // Remember searches that found something, newest first
  const rememberSearch = async (term: string) => {
    const raw = await userStorage.getItem(RECENT_KEY);
    const recent: string[] = raw ? JSON.parse(raw) : [];
    const next = [term, ...recent.filter(t => t.toLowerCase() !== term.toLowerCase())].slice(0, RECENT_MAX);
    userStorage.setItem(RECENT_KEY, JSON.stringify(next));
  };

  useEffect(() => {
    const q = search.trim();
    if (q === query) return;
    const t = setTimeout(() => setQuery(q), q ? 350 : 0);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    pageRef.current = 1;
    hasMoreRef.current = true;
    fetchRecipes(true);
  }, [query, filters]);

  const loadUser = async () => {
    const raw = await AsyncStorage.getItem('user');
    if (raw) setUser(JSON.parse(raw));
  };

  const loadStreak = async () => {
    try {
      const res = await apiClient.get('/profile/streak');
      setStreak(res.data.cooking_streak ?? 0);
      setCheckedInToday(res.data.checked_in_today ?? false);
    } catch { /* silent */ }
  };

  const fetchRecipes = useCallback(async (reset = false) => {
    if (!reset && (loadingMoreRef.current || !hasMoreRef.current)) return;
    const currentPage = reset ? 1 : pageRef.current;
    reset ? setLoading(true) : setLoadingMore(true);
    loadingMoreRef.current = true;
    const requestId = ++requestIdRef.current;

    try {
      let data: Recipe[];
      if (query || filterCount > 0) {
        const res = await apiClient.get('/recipes/search', { params: {
          q: query || undefined, dataset_only: false, limit: 60,
          cuisine: filters.cuisine ?? undefined, difficulty: filters.difficulty ?? undefined,
          max_time: filters.maxTime ?? undefined, tag: filters.tag ?? undefined,
          preferences: filters.diet ?? undefined,  // diet filter (backend: core/dietary.py)
        } });
        data = res.data;
        hasMoreRef.current = false;
        setHasMore(false);
      } else {
        const res = await apiClient.get('/recipes', { params: { page: currentPage, limit: 20, dataset_only: false } });
        data = res.data;
        const more = data.length === 20;
        hasMoreRef.current = more;
        setHasMore(more);
        if (!reset) {
          pageRef.current = currentPage + 1;
          setPage(currentPage + 1);
        }
      }
      if (requestId !== requestIdRef.current) return; // a newer search replaced this one
      setLoadError(false);
      if (query && data.length > 0) rememberSearch(query);
      setRecipes(prev => {
        const existing = new Set(reset ? [] : prev.map(r => r.id));
        const unique = data.filter(r => !existing.has(r.id));
        return reset ? data : [...prev, ...unique];
      });
    } catch {
      if (requestId !== requestIdRef.current) return;
      if (reset) { setLoadError(true); setRecipes([]); }
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setLoadingMore(false);
        setRefreshing(false);
        loadingMoreRef.current = false;
      }
    }
  }, [query, filters]);

  // Typing (waiting for the debounce) or a search request in flight
  const searching = search.trim() !== query || (loading && !!query);

  const onRefresh = () => {
    setRefreshing(true);
    loadForYou();
    pageRef.current = 1;
    hasMoreRef.current = true;
    fetchRecipes(true);
  };

  const handleCheckin = async () => {
    setStreakLoading(true);
    try {
      const res = await apiClient.post('/profile/checkin');
      setStreak(res.data.cooking_streak);
      setCheckedInToday(true);
      if (res.data.message === 'Already checked in today') {
        Alert.alert('Already checked in', 'Your streak already counts today.');
      } else {
        Alert.alert('Checked in', `${res.data.cooking_streak}-day cooking streak`);
      }
    } catch {
      Alert.alert('Couldn’t check in', 'Check your connection and try again.');
    } finally {
      setStreakLoading(false);
    }
  };

  const totalTime = (r: Recipe) => (r.prep_time ?? 0) + (r.cook_time ?? 0);

  const renderRecipeCard = ({ item }: { item: Recipe }) => (
    <Pressable
      style={({ pressed }) => ({ width: cardW, marginBottom: space.xxl, marginHorizontal: cols === 1 ? space.l : 0, opacity: pressed ? 0.85 : 1 })}
      onPress={() => navigation.navigate('RecipeDetail', { recipeId: item.id })}
    >
      <View style={{ borderRadius: radius.card, overflow: 'hidden', backgroundColor: color.raised }}>
        {item.image_url ? (
          <Image source={{ uri: item.image_url }} style={{ width: '100%', aspectRatio: 4 / 3 }} resizeMode="cover" />
        ) : (
          <View style={{ width: '100%', aspectRatio: 4 / 3, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="restaurant-outline" size={icon.l} color={color.textDisabled} />
          </View>
        )}
        {totalTime(item) > 0 && (
          <View style={{
            position: 'absolute', bottom: space.s, left: space.s,
            backgroundColor: color.scrim, borderRadius: radius.tag,
            paddingHorizontal: 6, paddingVertical: 2,
          }}>
            <Text mono style={{ color: '#FFFFFF', fontSize: 12 }}>{totalTime(item)} min</Text>
          </View>
        )}
      </View>
      <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '500', marginTop: space.s }} numberOfLines={2}>{item.title}</Text>
      {item.cuisine ? (
        <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }}>{item.cuisine}</Text>
      ) : null}
    </Pressable>
  );

  // Keep refs in sync so stable callbacks always read fresh values
  streakDataRef.current = { streak, checkedInToday, streakLoading };
  handleCheckinRef.current = handleCheckin;

  // Stable onCheckin — won't change reference, won't break React.memo comparison
  const stableOnCheckin = useCallback(() => handleCheckinRef.current(), []);

  const openRecipe = useCallback((id: number) => navigation.navigate('RecipeDetail', { recipeId: id }), [navigation]);

  // Header passed as an element (not a component), so it re-renders with new
  // data without remounting; StreakSection and RecipeRow are memoised.
  const listHeader = useMemo(() => (
    <View>
      <StreakSection
        streak={streak}
        checkedInToday={checkedInToday}
        streakLoading={streakLoading}
        onCheckin={stableOnCheckin}
      />

      {pantryCount !== null && pantryCount < 2 ? (
        <Pressable
          onPress={() => navigation.navigate('Match')}
          style={({ pressed }) => ({
            flexDirection: 'row', alignItems: 'center', gap: space.m,
            marginHorizontal: space.l, marginBottom: space.xxxl, padding: space.l,
            borderRadius: radius.card, borderWidth: 1, borderColor: color.hairline,
            backgroundColor: pressed ? color.raised : color.card,
          })}
        >
          <Ionicons name="basket-outline" size={icon.l} color={color.textSecondary} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '500' }}>What’s in your kitchen?</Text>
            <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }}>Add a few ingredients to see what you can cook</Text>
          </View>
          <Ionicons name="chevron-forward" size={icon.s} color={color.textMuted} />
        </Pressable>
      ) : (
        <RecipeRow
          title="Cook with what you have"
          reason={`Matched against the ${pantryCount ?? 0} ingredients in your pantry`}
          items={cookRow}
          loading={cookLoading}
          onOpen={openRecipe}
        />
      )}

      {lastSearch && (
        <RecipeRow
          title={`Because you searched “${lastSearch}”`}
          reason="From your recent searches"
          items={searchRow}
          loading={searchRowLoading}
          onOpen={openRecipe}
        />
      )}

      <Text style={{ fontSize: 20, lineHeight: 26, fontWeight: '600', paddingHorizontal: space.l, marginBottom: space.m }}>
        All recipes
      </Text>
    </View>
  ), [streak, checkedInToday, streakLoading, pantryCount, cookRow, cookLoading, lastSearch, searchRow, searchRowLoading]);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
      {/* Header + search — outside FlatList so the keyboard never dismisses */}
      <View style={{ paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: space.l }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 44, marginBottom: space.m }}>
          <Text style={{ fontSize: 20, fontWeight: '600' }}>ReciLink</Text>
          <Avatar name={user?.username} size={32} />
        </View>

        <View style={{
          flexDirection: 'row', alignItems: 'center', gap: space.s, height: 44,
          backgroundColor: color.raised, borderRadius: radius.control, paddingHorizontal: space.m,
        }}>
          {searching ? (
            <ActivityIndicator size="small" color={color.textMuted} style={{ width: 18 }} />
          ) : (
            <Ionicons name="search-outline" size={18} color={color.textMuted} />
          )}
          <TextInput
            style={{ flex: 1, fontSize: 15, height: 44 }}
            placeholder="Search recipes"
            value={search}
            onChangeText={setSearch}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
          {search ? (
            <Pressable onPress={() => setSearch('')} hitSlop={8} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={color.textMuted} />
            </Pressable>
          ) : null}
        </View>
        {/* Filters */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s, marginTop: space.m }}>
          <Pressable
            onPress={() => { setDraft(filters); setFilterOpen(true); }}
            accessibilityLabel="Filter recipes"
            style={({ pressed }) => ({
              flexDirection: 'row', alignItems: 'center', gap: space.xs, height: 32, paddingHorizontal: space.m, borderRadius: 8,
              backgroundColor: filterCount ? color.accentTint : pressed ? color.sunken : color.raised,
              borderWidth: 1, borderColor: filterCount ? color.accent : 'transparent',
            })}
          >
            <Ionicons name="options-outline" size={16} color={filterCount ? color.accent : color.textSecondary} />
            <Text style={{ fontSize: 14, color: filterCount ? color.accent : color.textSecondary }}>
              Filters{filterCount ? ` ${filterCount}` : ''}
            </Text>
          </Pressable>
          {([
            filters.cuisine && { key: 'cuisine', label: filters.cuisine },
            filters.difficulty && { key: 'difficulty', label: filters.difficulty },
            filters.maxTime && { key: 'maxTime', label: `≤ ${filters.maxTime} min` },
            filters.tag && { key: 'tag', label: filters.tag.charAt(0).toUpperCase() + filters.tag.slice(1) },
            filters.diet && { key: 'diet', label: filters.diet },
          ].filter(Boolean) as { key: keyof Filters; label: string }[]).map(f => (
            <Pressable
              key={f.key}
              onPress={() => setFilters(prev => ({ ...prev, [f.key]: null }))}
              accessibilityLabel={`Remove filter ${f.label}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, height: 32, paddingHorizontal: space.m, borderRadius: 8, backgroundColor: color.raised }}
            >
              <Text style={{ fontSize: 14, color: color.textSecondary }}>{f.label}</Text>
              <Ionicons name="close" size={14} color={color.textMuted} />
            </Pressable>
          ))}
        </ScrollView>

        {filtered ? (
          <Text style={{ fontSize: 13, color: color.textMuted, marginTop: space.s }} numberOfLines={1}>
            {searching
              ? `Searching for “${search.trim()}”…`
              : loadError
                ? 'Search failed'
                : `${recipes.length >= 60 ? 'Top 60' : recipes.length} ${recipes.length === 1 ? 'recipe' : 'recipes'}${query ? ` for “${query}”` : ''}${filterCount ? ' with your filters' : ''}`}
          </Text>
        ) : null}
      </View>

      <FlatList
        key={`cols-${cols}`}
        data={recipes}
        numColumns={cols}
        onLayout={e => setListW(e.nativeEvent.layout.width)}
        keyExtractor={item => item.id.toString()}
        renderItem={renderRecipeCard}
        ListHeaderComponent={filtered ? undefined : listHeader}
        style={{ opacity: searching && recipes.length > 0 ? 0.4 : 1 }}
        columnWrapperStyle={cols > 1 ? { gap: space.m, paddingHorizontal: space.l } : undefined}
        contentContainerStyle={{ paddingBottom: space.xxl }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={color.textMuted} />}
        onEndReached={() => !filtered && fetchRecipes()}
        onEndReachedThreshold={0.4}
        ListFooterComponent={loadingMore ? <ActivityIndicator color={color.textMuted} style={{ paddingVertical: space.l }} /> : undefined}
        ListEmptyComponent={
          loading || searching ? (
            <View style={{ paddingVertical: 64, alignItems: 'center' }}>
              <ActivityIndicator color={color.textMuted} />
            </View>
          ) : loadError ? (
            <View style={{ alignItems: 'center' }}>
              <Empty icon="cloud-offline-outline" title="Couldn’t load recipes" body="Check your connection and try again" />
              <Pressable onPress={() => fetchRecipes(true)} hitSlop={8}>
                <Text style={{ fontSize: 15, fontWeight: '500', color: color.accent }}>Try again</Text>
              </Pressable>
            </View>
          ) : (
            <View style={{ alignItems: 'center' }}>
              <Empty icon="restaurant-outline" title="No recipes found"
                body={query ? `Nothing matches “${query}”${filterCount ? ' with these filters' : ''}` : filterCount ? 'Nothing matches these filters' : undefined} />
              {filterCount > 0 && (
                <Pressable onPress={() => setFilters(NO_FILTERS)} hitSlop={8}>
                  <Text style={{ fontSize: 15, fontWeight: '500', color: color.accent }}>Clear filters</Text>
                </Pressable>
              )}
            </View>
          )
        }
      />

      <Modal visible={filterOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setFilterOpen(false)}>
        <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 56, paddingHorizontal: space.l, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
            <Pressable onPress={() => setDraft(NO_FILTERS)} hitSlop={8}>
              <Text style={{ fontSize: 15, color: color.textSecondary }}>Reset</Text>
            </Pressable>
            <Text style={{ fontSize: 17, fontWeight: '600' }}>Filters</Text>
            <Pressable onPress={() => { setFilters(draft); setFilterOpen(false); }} hitSlop={8}>
              <Text style={{ fontSize: 15, fontWeight: '500', color: color.accent }}>Show</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={{ padding: space.xl, gap: space.xxl }}>
            {([
              { key: 'cuisine', label: 'Cuisine', options: CUISINES.map(c => ({ value: c, label: c })) },
              { key: 'difficulty', label: 'Difficulty', options: DIFFICULTIES.map(d => ({ value: d, label: d })) },
              { key: 'maxTime', label: 'Total time', options: TIMES.map(t => ({ value: t, label: `Up to ${t} min` })) },
              { key: 'tag', label: 'Tag', options: TAGS.map(t => ({ value: t, label: t.charAt(0).toUpperCase() + t.slice(1) })) },
              { key: 'diet', label: 'Diet', options: DIET_OPTIONS.map(d => ({ value: d, label: d })) },
            ] as { key: keyof Filters; label: string; options: { value: string | number; label: string }[] }[]).map(group => (
              <View key={group.key}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: color.textSecondary, marginBottom: space.s }}>{group.label}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
                  {group.options.map(o => {
                    const on = draft[group.key] === o.value;
                    return (
                      <Pressable
                        key={String(o.value)}
                        onPress={() => setDraft(prev => ({ ...prev, [group.key]: on ? null : o.value }))}
                        style={{
                          height: 36, paddingHorizontal: space.m, borderRadius: 8, justifyContent: 'center', borderWidth: 1,
                          borderColor: on ? color.accent : color.hairlineStrong, backgroundColor: on ? color.accentTint : color.card,
                        }}
                      >
                        <Text style={{ fontSize: 14, color: on ? color.accent : color.textSecondary }}>{o.label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}
