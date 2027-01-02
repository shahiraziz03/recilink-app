import React, { useEffect, useState } from 'react';
import {
  View, FlatList, ActivityIndicator,
  Image, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import apiClient from '../api/apiClient';
import { Text, Button, Empty, Pressable } from '../ui';
import { color, space, radius, icon } from '../theme';

type SimilarRecipe = {
  id: number;
  title: string;
  cuisine: string | null;
  difficulty: string | null;
  prep_time: number | null;
  cook_time: number | null;
  image_url: string | null;
  saves_count: number;
  comments_count: number;
  jaccard_score: number;
  shared_ingredients: number;
};

export default function SimilarRecipesScreen({ route, navigation }: any) {
  const { recipeId, recipeTitle } = route.params;
  const [recipes, setRecipes] = useState<SimilarRecipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => { load(); }, [recipeId]);

  const load = async (refresh = false) => {
    refresh ? setRefreshing(true) : setLoading(true);
    setError(false);
    try {
      const res = await apiClient.get(`/recommendations/recipes/${recipeId}/similar`, {
        params: { limit: 12 },
      });
      setRecipes(res.data);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  const totalTime = (r: SimilarRecipe) => (r.prep_time ?? 0) + (r.cook_time ?? 0);

  // Ranked list: each row carries its similarity as a thin bar.
  // The best match leads in ember; the rest sit in neutral.
  const renderCard = ({ item, index }: { item: SimilarRecipe; index: number }) => {
    const pct = Math.round(item.jaccard_score * 100);
    const top = recipes[0] ? Math.max(1, Math.round(recipes[0].jaccard_score * 100)) : 100;
    return (
      <Pressable
        onPress={() => navigation.push('RecipeDetail', { recipeId: item.id })}
        style={({ pressed }) => ({
          flexDirection: 'row', alignItems: 'center', gap: space.m,
          paddingHorizontal: space.l, paddingVertical: space.m,
          backgroundColor: pressed ? color.raised : 'transparent',
        })}
      >
        <View style={{ width: 64, height: 64, borderRadius: 10, overflow: 'hidden', backgroundColor: color.raised }}>
          {item.image_url ? (
            <Image source={{ uri: item.image_url }} style={{ width: 64, height: 64 }} resizeMode="cover" />
          ) : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="restaurant-outline" size={icon.m} color={color.textDisabled} />
            </View>
          )}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '500' }} numberOfLines={2}>{item.title}</Text>
          <Text mono style={{ fontSize: 12, color: color.textMuted, marginTop: 2 }}>
            {item.shared_ingredients} shared{totalTime(item) > 0 ? ` · ${totalTime(item)} min` : ''}
          </Text>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: color.sunken, marginTop: space.s, overflow: 'hidden' }}>
            <View style={{ width: `${(pct / top) * 100}%`, height: '100%', backgroundColor: index === 0 ? color.ember : color.textDisabled }} />
          </View>
        </View>
        <Text mono style={{ width: 44, textAlign: 'right', fontSize: 14, fontWeight: '500', color: index === 0 ? color.text : color.textSecondary }}>
          {pct}%
        </Text>
      </Pressable>
    );
  };

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', height: 56, paddingHorizontal: space.s, gap: space.xs, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
        <Pressable onPress={() => navigation.goBack()} accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={icon.l} color={color.textSecondary} />
        </Pressable>
        <View style={{ flex: 1, paddingRight: space.l }}>
          <Text style={{ fontSize: 12, color: color.textMuted }}>Similar to</Text>
          <Text style={{ fontSize: 15, fontWeight: '500' }} numberOfLines={1}>{recipeTitle}</Text>
        </View>
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={color.textMuted} />
          <Text style={{ color: color.textMuted, marginTop: space.m, fontSize: 13 }}>Comparing ingredients</Text>
        </View>
      ) : error ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Empty icon="cloud-offline-outline" title="Couldn’t load similar recipes" body="Check that the server is running, then try again" />
          <Button title="Try again" variant="secondary" size="m" onPress={() => load()} />
        </View>
      ) : (
        <FlatList
          data={recipes}
          keyExtractor={item => item.id.toString()}
          renderItem={renderCard}
          contentContainerStyle={{ paddingBottom: space.xxl }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={color.textMuted} />}
          ListHeaderComponent={
            recipes.length > 0 ? (
              <View style={{ paddingHorizontal: space.l, paddingTop: space.xl, paddingBottom: space.s }}>
                <Text style={{ fontSize: 20, lineHeight: 26, fontWeight: '600' }}>
                  <Text mono style={{ fontSize: 20, fontWeight: '500' }}>{recipes.length}</Text> recipes with shared ingredients
                </Text>
                <Text style={{ fontSize: 13, color: color.textMuted, marginTop: space.xs }}>
                  Ranked by Jaccard similarity on the ingredient graph
                </Text>
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <Empty icon="git-network-outline" title="No similar recipes yet" body="Its ingredients don’t overlap enough with other recipes" />
          }
        />
      )}
    </SafeAreaView>
  );
}
