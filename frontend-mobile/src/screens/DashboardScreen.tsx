// Taste dashboard (FR54, FR55, FR57): the mobile version of the web Dashboard.
// Reads the same endpoints as the web app, /profile/stats and
// /profile/stats/try-next, so both apps always show the same numbers.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, ScrollView, Image, ActivityIndicator, RefreshControl, LayoutChangeEvent } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import Svg, { Line } from 'react-native-svg';
import apiClient from '../api/apiClient';
import { Text, Button, Pressable } from '../ui';
import { color, space, radius, icon, shadow } from '../theme';

type Named = { name: string; count: number };
type MyRecipe = {
  id: number; title: string; image_url: string | null; cuisine: string | null;
  saved: boolean; posted: boolean; ingredients: string[];
};
type NextRecipe = {
  id: number; title: string; image_url: string | null; cuisine: string | null;
  ingredients: string[]; reason: string;
};
type Stats = {
  cuisine_filter: string | null;
  saved_count: number; posted_count: number;
  favourite_cuisine: string | null; favourite_cuisine_count: number;
  cuisines: Named[]; main_ingredients: Named[]; top_ingredients: Named[];
  total_recipes: number; all_total: number;
  cooking_streak: number;
  signature: { name: string; count: number; everyone_percent: number } | null;
  graph_ingredients: string[];
  recipes: MyRecipe[];
};

const MIN_RECIPES = 3   // fewer than this says nothing about a taste (same as web)
const MINE_PER_PAGE = 4 // more names would overlap on a phone
const NEXT_SHOWN = 2
const GRAPH_HEIGHT = 340
const NODE = 52
const LABEL_W = 84

const cap = (t?: string | null) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : '');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Same wording rules as the web dashboard
function headline(s: Stats) {
  if (s.cuisine_filter) {
    return s.signature
      ? `For ${s.cuisine_filter} recipes, your signature ingredient is ${s.signature.name}.`
      : `You saved or posted ${plural(s.total_recipes, `${s.cuisine_filter} recipe`)}.`;
  }
  const leans = s.favourite_cuisine && s.favourite_cuisine_count * 2 > s.total_recipes;
  const taste = leans ? `Your taste is mostly ${s.favourite_cuisine}` : 'You like a mix of cuisines';
  return s.signature ? `${taste}, and your signature ingredient is ${s.signature.name}.` : `${taste}.`;
}

function explanation(s: Stats) {
  if (!s.signature) return 'No single ingredient stands out from the other recipes on ReciLink yet.';
  const mine = Math.round((100 * s.signature.count) / s.total_recipes);
  const everyone = s.signature.everyone_percent < 1 ? 'less than 1' : s.signature.everyone_percent;
  return `It is in ${mine}% of the ${s.cuisine_filter ? `${s.cuisine_filter} ` : ''}recipes you saved or posted, but only ${everyone}% of all recipes on ReciLink.`;
}

function favouriteCuisine(s: Stats) {
  if (!s.favourite_cuisine) return 'None yet';
  const tie = !s.cuisine_filter && s.cuisines.length > 1 && s.cuisines[0].count === s.cuisines[1].count;
  return tie ? 'A mix' : s.favourite_cuisine;
}

// Positions in % of the graph area: my recipes on the left of the ring,
// suggestions on the right; one kind alone uses the whole ring.
function ringPlaces(mine: number, next: number) {
  const at = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    return { x: 50 + 36 * Math.cos(a), y: 50 + 36 * Math.sin(a) };
  };
  const circle = (n: number) => Array.from({ length: n }, (_, i) => at(180 + (i * 360) / n));
  const arc = (n: number, middle: number, step: number) =>
    Array.from({ length: n }, (_, i) => at(middle + (i - (n - 1) / 2) * step));
  if (!next) return { mine: circle(mine), next: [] };
  if (!mine) return { mine: [], next: circle(next) };
  return { mine: arc(mine, 180, mine > 3 ? 42 : 56), next: arc(next, 0, 70) };
}

function Photo({ uri, size, rounded }: { uri: string | null; size: number; rounded: number }) {
  const [failed, setFailed] = useState(false);
  if (uri && !failed) {
    return <Image source={{ uri }} onError={() => setFailed(true)} style={{ width: size, height: size, borderRadius: rounded, backgroundColor: color.raised }} />;
  }
  return (
    <View style={{ width: size, height: size, borderRadius: rounded, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name="restaurant-outline" size={size * 0.4} color={color.textDisabled} />
    </View>
  );
}

function Chip({ label, on, onPress, small }: { label: string; on: boolean; onPress: () => void; small?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={{
        height: small ? 28 : 32, paddingHorizontal: small ? space.s + 2 : space.m, borderRadius: 8, justifyContent: 'center',
        backgroundColor: on ? color.accentTint : color.raised,
        borderWidth: 1, borderColor: on ? color.accent : 'transparent',
      }}
    >
      <Text style={{ fontSize: small ? 13 : 14, color: on ? color.accent : color.textSecondary }}>{label}</Text>
    </Pressable>
  );
}

function StatCard({ label, value, mono }: { label: string; value: string | number; mono?: boolean }) {
  return (
    <View style={{ flex: 1, backgroundColor: color.card, borderRadius: radius.card, padding: space.l, ...shadow.card }}>
      <Text style={{ fontSize: 13, color: color.textMuted }}>{label}</Text>
      <Text
        mono={mono}
        numberOfLines={2}
        style={mono
          ? { fontSize: 28, lineHeight: 34, fontWeight: '500', marginTop: space.xs }
          : { fontSize: 18, lineHeight: 24, fontWeight: '600', marginTop: space.xs }}
      >
        {value}
      </Text>
    </View>
  );
}

function Bars({ title, note, rows, total, active, onPick }: {
  title: string; note: string; rows: Named[]; total: number; active?: string; onPick?: (name: string) => void;
}) {
  return (
    <View style={{ backgroundColor: color.card, borderRadius: radius.card, padding: space.l, ...shadow.card }}>
      <Text style={{ fontSize: 17, fontWeight: '600' }}>{title}</Text>
      <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2, marginBottom: space.s }}>{note}</Text>
      {rows.map(row => {
        const on = row.name === active;
        const body = (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: 36 }}>
            <Text style={{ width: 112, fontSize: 14, fontWeight: on ? '600' : '400', color: on ? color.accent : color.text }} numberOfLines={1}>
              {cap(row.name)}
            </Text>
            <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: color.raised }}>
              <View style={{ width: `${(100 * row.count) / Math.max(total, 1)}%`, height: 6, borderRadius: 3, backgroundColor: color.accent }} />
            </View>
            <Text mono style={{ width: 24, textAlign: 'right', fontSize: 13, color: color.textMuted }}>{row.count}</Text>
          </View>
        );
        return onPick ? (
          <Pressable key={row.name} onPress={() => onPick(row.name)} accessibilityLabel={`Show ${row.name} in the graph`}>{body}</Pressable>
        ) : <View key={row.name}>{body}</View>;
      })}
    </View>
  );
}

export default function DashboardScreen({ navigation }: any) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [tryNext, setTryNext] = useState<NextRecipe[] | null>(null);
  const [cuisine, setCuisine] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [graphW, setGraphW] = useState(0);
  const requestRef = useRef(0); // only the latest answer is shown
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const graphY = useRef(0);      // graph card's y inside the stats block
  const statsY = useRef(0);      // stats block's y inside the scroll content

  const load = useCallback(async (wanted: string | null) => {
    const id = ++requestRef.current;
    try {
      const res = await apiClient.get('/profile/stats', { params: wanted ? { cuisine: wanted } : {} });
      if (id !== requestRef.current) return;
      setStats(res.data);
      setError(false);
    } catch {
      if (id === requestRef.current) setError(true);
    } finally {
      if (id === requestRef.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  const loadTryNext = useCallback(() => {
    // Suggestions come later; the page works without them
    apiClient.get('/profile/stats/try-next')
      .then(res => setTryNext(res.data?.recipes || []))
      .catch(() => setTryNext(old => old || []));
  }, []);

  useEffect(() => { load(null); loadTryNext(); }, [load, loadTryNext]);

  const pickCuisine = (value: string | null) => {
    if (value === cuisine) return;
    setCuisine(value); setFocus(null); setSelectedId(null); setPage(0); setLoading(true);
    load(value);
  };

  const pickIngredient = (name: string) => { setFocus(name); setSelectedId(null); setPage(0); };

  const pickFromBars = (name: string) => {
    pickIngredient(name);
    scrollRef.current?.scrollTo({ y: Math.max(statsY.current + graphY.current - space.l, 0), animated: true });
  };

  const refresh = () => { setRefreshing(true); load(cuisine); loadTryNext(); };
  const openRecipe = (id: number) => navigation.navigate('RecipeDetail', { recipeId: id });

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', height: 56, paddingHorizontal: space.s, gap: space.xs, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
      <Pressable onPress={() => navigation.goBack()} accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="arrow-back" size={icon.l} color={color.textSecondary} />
      </Pressable>
      <Text style={{ fontSize: 17, fontWeight: '600' }}>Your dashboard</Text>
    </View>
  );

  // ── Loading, error and "not enough recipes yet" ─────────────────────────────
  if (!stats) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
        {header}
        {error && !loading ? (
          <View style={{ padding: space.xxl, alignItems: 'center', gap: space.l }}>
            <Text style={{ fontSize: 15, fontWeight: '500' }}>Couldn’t load your dashboard</Text>
            <Button title="Try again" variant="secondary" onPress={() => { setLoading(true); setError(false); load(cuisine); }} />
          </View>
        ) : (
          <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color={color.textMuted} /></View>
        )}
      </SafeAreaView>
    );
  }

  if (stats.all_total < MIN_RECIPES) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
        {header}
        <View style={{ padding: space.xl, gap: space.m }}>
          <Text style={{ fontSize: 22, lineHeight: 28, fontWeight: '600' }}>Your dashboard needs a few more recipes</Text>
          <Text style={{ fontSize: 15, lineHeight: 22, color: color.textSecondary }}>
            Save or post {MIN_RECIPES} recipes to see your favourite cuisine, your signature ingredient and your ingredient graph. You have {stats.all_total} so far.
          </Text>
          <Button title="Find recipes to save" onPress={() => navigation.navigate('Home')} style={{ marginTop: space.m }} />
        </View>
      </SafeAreaView>
    );
  }

  // ── Graph data (same rules as the web dashboard) ──────────────────────────────
  const center = focus || stats.graph_ingredients[0];
  const mineIds = new Set(stats.recipes.map(r => r.id));
  const uses = (r: { ingredients: string[] }) => r.ingredients.includes(center);
  const allMine = stats.recipes.filter(uses).sort((a, b) => Number(Boolean(b.image_url)) - Number(Boolean(a.image_url)));
  const pages = Math.max(1, Math.ceil(allMine.length / MINE_PER_PAGE));
  const first = (page % pages) * MINE_PER_PAGE;
  const mine = allMine.slice(first, first + MINE_PER_PAGE);
  const next = (tryNext || [])
    .filter(r => uses(r) && !mineIds.has(r.id) && (!stats.cuisine_filter || r.cuisine === stats.cuisine_filter))
    .slice(0, NEXT_SHOWN);
  const places = ringPlaces(mine.length, next.length);
  const nodes = [
    ...mine.map((recipe, i) => ({ recipe, place: places.mine[i], dashed: false, reason: recipe.posted ? 'You posted this' : 'You saved this' })),
    ...next.map((recipe, i) => ({ recipe, place: places.next[i], dashed: true, reason: recipe.reason })),
  ];
  const selected = nodes.find(n => n.recipe.id === selectedId) || nodes[0];
  const others = selected ? selected.recipe.ingredients.filter(i => i !== center) : [];
  const ingredientChips = [...stats.graph_ingredients, ...(stats.graph_ingredients.includes(center) ? [] : [center])];
  const hasData = stats.total_recipes > 0;

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
      {header}
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ padding: space.l, paddingBottom: space.giant, gap: space.l }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={color.textMuted} />}
      >
        <View>
          <Text style={{ fontSize: 22, lineHeight: 28, fontWeight: '600' }}>{headline(stats)}</Text>
          <Text style={{ fontSize: 14, lineHeight: 20, color: color.textSecondary, marginTop: space.s }}>{explanation(stats)}</Text>
        </View>

        {/* Cuisine filter (FR57) */}
        {stats.cuisines.length > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s }}>
            {[null, ...stats.cuisines.map(c => c.name)].map(value => (
              <Chip key={value ?? 'all'} label={value ?? 'All'} on={value === cuisine} onPress={() => pickCuisine(value)} />
            ))}
          </ScrollView>
        )}

        {hasData && (
          <View
            onLayout={(e: LayoutChangeEvent) => { statsY.current = e.nativeEvent.layout.y; }}
            style={{ gap: space.l, opacity: loading ? 0.5 : 1 }}
            pointerEvents={loading ? 'none' : 'auto'}
          >
            <View style={{ flexDirection: 'row', gap: space.m }}>
              <StatCard label="Recipes saved" value={stats.saved_count} mono />
              <StatCard label="Recipes posted" value={stats.posted_count} mono />
            </View>
            <View style={{ flexDirection: 'row', gap: space.m }}>
              <StatCard label={stats.cuisine_filter ? 'Cuisine' : 'Favourite cuisine'} value={favouriteCuisine(stats)} />
              <StatCard label="Signature ingredient" value={cap(stats.signature?.name) || 'None yet'} />
            </View>

            {/* Cooking streak (FR56) */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, backgroundColor: color.card, borderRadius: radius.card, padding: space.l, ...shadow.card }}>
              <Ionicons name={stats.cooking_streak > 0 ? 'flame' : 'flame-outline'} size={icon.l} color={stats.cooking_streak > 0 ? color.ember : color.textMuted} />
              <View style={{ flex: 1 }}>
                <Text mono style={{ fontSize: 20, fontWeight: '500' }}>
                  {stats.cooking_streak} {stats.cooking_streak === 1 ? 'day' : 'days'}
                </Text>
                <Text style={{ fontSize: 13, color: color.textMuted }}>
                  {stats.cooking_streak > 0 ? 'Cooking streak' : 'Cooking streak · check in on your profile to start one'}
                </Text>
              </View>
            </View>

            {/* Ingredient graph */}
            {stats.graph_ingredients.length > 0 && (
              <View
                onLayout={(e: LayoutChangeEvent) => { graphY.current = e.nativeEvent.layout.y; }}
                style={{ backgroundColor: color.card, borderRadius: radius.card, padding: space.l, ...shadow.card }}
              >
                <Text style={{ fontSize: 17, fontWeight: '600' }}>Your ingredient graph</Text>
                <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }}>
                  These ingredients stand out in what you saved or posted. Pick one to see its recipes.
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s, paddingTop: space.m }}>
                  {ingredientChips.map(name => (
                    <Chip key={name} label={cap(name)} on={name === center} onPress={() => pickIngredient(name)} />
                  ))}
                </ScrollView>

                {/* Selected recipe, above the graph so a tap never moves it */}
                <View style={{ marginTop: space.m, borderRadius: radius.control, backgroundColor: color.bg, padding: space.m, minHeight: 150 }}>
                  {selected ? (
                    <>
                      <View style={{ flexDirection: 'row', gap: space.m, alignItems: 'center' }}>
                        <Photo uri={selected.recipe.image_url} size={48} rounded={radius.control} />
                        <View style={{ flex: 1 }}>
                          <Text style={{ fontSize: 15, fontWeight: '600' }} numberOfLines={2}>{cap(selected.recipe.title)}</Text>
                          <Text style={{ fontSize: 13, color: color.textMuted }}>
                            {selected.reason}{others.length > 0 ? '. Also uses:' : ''}
                          </Text>
                        </View>
                      </View>
                      {others.length > 0 && (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs + 2, paddingTop: space.s }}>
                          {others.map(name => (
                            <Chip key={name} small label={cap(name)} on={false} onPress={() => pickIngredient(name)} />
                          ))}
                        </ScrollView>
                      )}
                      <Button title="Open recipe" size="m" onPress={() => openRecipe(selected.recipe.id)} style={{ marginTop: space.m }} />
                    </>
                  ) : (
                    <Text style={{ fontSize: 14, color: color.textSecondary }}>No recipe uses {center} yet.</Text>
                  )}
                </View>

                {/* The ring: ingredient in the centre, recipes around it */}
                <View onLayout={e => setGraphW(e.nativeEvent.layout.width)} style={{ height: GRAPH_HEIGHT, marginTop: space.s }}>
                  {graphW > 0 && (
                    <>
                      <Svg width={graphW} height={GRAPH_HEIGHT} style={{ position: 'absolute' }}>
                        {nodes.map(({ recipe, place, dashed }) => (
                          <Line
                            key={recipe.id}
                            x1={graphW / 2} y1={GRAPH_HEIGHT / 2}
                            x2={(place.x / 100) * graphW} y2={(place.y / 100) * GRAPH_HEIGHT}
                            stroke={dashed ? color.textMuted : color.ember}
                            strokeWidth={recipe.id === selected?.recipe.id ? 3 : 2}
                            strokeDasharray={dashed ? '6 5' : undefined}
                          />
                        ))}
                      </Svg>
                      <View style={{
                        position: 'absolute', left: graphW / 2 - 42, top: GRAPH_HEIGHT / 2 - 42, width: 84, height: 84,
                        borderRadius: 42, backgroundColor: color.accent, alignItems: 'center', justifyContent: 'center', padding: space.xs,
                      }}>
                        <Text style={{ color: color.onAccent, fontSize: 13, fontWeight: '600', textAlign: 'center' }} numberOfLines={3}>{cap(center)}</Text>
                      </View>
                      {nodes.map(({ recipe, place, dashed }) => {
                        const x = (place.x / 100) * graphW;
                        const y = (place.y / 100) * GRAPH_HEIGHT;
                        const above = place.y < 45; // name above the photo, away from the line
                        const on = recipe.id === selected?.recipe.id;
                        return (
                          <Pressable
                            key={recipe.id}
                            onPress={() => setSelectedId(recipe.id)}
                            accessibilityLabel={`${recipe.title}, ${dashed ? 'suggested for you' : 'yours'}`}
                            style={{
                              position: 'absolute', width: LABEL_W, left: x - LABEL_W / 2, alignItems: 'center',
                              flexDirection: above ? 'column-reverse' : 'column',
                              ...(above ? { bottom: GRAPH_HEIGHT - y - NODE / 2 } : { top: y - NODE / 2 }),
                            }}
                          >
                            <View style={{
                              width: NODE, height: NODE, borderRadius: NODE / 2, padding: 2, backgroundColor: color.card,
                              borderWidth: 2, borderStyle: dashed ? 'dashed' : 'solid',
                              borderColor: on ? color.text : dashed ? color.textMuted : color.ember,
                            }}>
                              <Photo uri={recipe.image_url} size={NODE - 8} rounded={(NODE - 8) / 2} />
                            </View>
                            <Text numberOfLines={2} style={{ fontSize: 11, lineHeight: 14, textAlign: 'center', marginVertical: 2, fontWeight: on ? '600' : '400' }}>
                              {cap(recipe.title)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </>
                  )}
                </View>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space.l, rowGap: space.xs }}>
                  {mine.length > 0 && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
                      <View style={{ width: 20, borderTopWidth: 2, borderColor: color.ember }} />
                      <Text style={{ fontSize: 12, color: color.textMuted }}>Saved or posted by you</Text>
                    </View>
                  )}
                  {next.length > 0 && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
                      <View style={{ width: 20, borderTopWidth: 2, borderStyle: 'dashed', borderColor: color.textMuted }} />
                      <Text style={{ fontSize: 12, color: color.textMuted }}>Suggested for you</Text>
                    </View>
                  )}
                </View>
                <Text style={{ fontSize: 13, lineHeight: 18, color: color.textSecondary, marginTop: space.s }}>
                  {allMine.length === 0
                    ? `No recipe you saved or posted uses ${center} yet.`
                    : `${plural(allMine.length, 'recipe')} you saved or posted ${allMine.length === 1 ? 'uses' : 'use'} ${center}.`}
                  {' '}Tap a recipe to see what else is in it.
                </Text>
                {pages > 1 && (
                  <Pressable onPress={() => { setPage((page % pages) + 1); setSelectedId(null); }} hitSlop={8} style={{ marginTop: space.s }}>
                    <Text style={{ fontSize: 14, fontWeight: '500', color: color.accent }}>
                      {page % pages === pages - 1 ? 'Back to the first' : `Show more (${first + 1}–${first + mine.length} of ${allMine.length})`}
                    </Text>
                  </Pressable>
                )}
              </View>
            )}

            <Bars
              title="Most common ingredients"
              note={`Out of ${plural(stats.total_recipes, 'recipe')} you saved or posted. Tap one to see it in the graph.`}
              rows={stats.top_ingredients}
              total={stats.total_recipes}
              active={center}
              onPick={pickFromBars}
            />
            <Bars
              title="Kinds of dishes"
              note={`Out of ${plural(stats.total_recipes, 'recipe')} you saved or posted.`}
              rows={stats.main_ingredients.slice(0, 6)}
              total={stats.total_recipes}
            />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
