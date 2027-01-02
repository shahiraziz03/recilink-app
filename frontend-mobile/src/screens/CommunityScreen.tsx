import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  View, FlatList, ActivityIndicator, Image, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import apiClient from '../api/apiClient';
import { Text, TextInput, Button, Avatar, Empty, Pressable } from '../ui';
import { color, space, radius, icon } from '../theme';

type PostRecipe = {
  id: number;
  title: string;
  description: string | null;
  cuisine: string | null;
  difficulty: string | null;
  prep_time: number | null;
  cook_time: number | null;
  image_url: string | null;
  contributor_id: number | null;
  contributor_username: string | null;
  saves_count: number;
  comments_count: number;
};

type CommunityPost = {
  id: number;
  caption: string | null;
  cover_photo_url: string | null;
  created_at: string;
  recipe: PostRecipe;
  posted_by: { id: number; username: string };
};

type DatasetRecipe = {
  id: number;
  title: string;
  cuisine: string | null;
  difficulty: string | null;
  prep_time: number | null;
  cook_time: number | null;
  image_url: string | null;
  contributor_id: number | null;
  saves_count: number;
  comments_count: number;
  created_at: string;
};

type FeedItem =
  | { type: 'community_post'; post: CommunityPost; key: string }
  | { type: 'section_header'; title: string; key: string }
  | { type: 'dataset_row'; left: DatasetRecipe; right?: DatasetRecipe; key: string }
  | { type: 'no_community'; key: string }
  | { type: 'no_results'; key: string };

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export default function CommunityScreen({ navigation }: any) {
  const [communityPosts, setCommunityPosts] = useState<CommunityPost[]>([]);
  const [datasetRecipes, setDatasetRecipes] = useState<DatasetRecipe[]>([]);
  const [communityLoading, setCommunityLoading] = useState(true);
  const [datasetLoading, setDatasetLoading]     = useState(true);
  const [datasetLoadingMore, setDatasetLoadingMore] = useState(false);
  const [search, setSearch]     = useState('');
  const listRef = useRef<FlatList<FeedItem>>(null);
  // New results start at the top, not at the old scroll position
  useEffect(() => { listRef.current?.scrollToOffset({ offset: 0, animated: false }); }, [search]);
  const [refreshing, setRefreshing] = useState(false);
  const [saved, setSaved]       = useState<Set<number>>(new Set());

  const datasetPageRef = useRef(1);
  const datasetHasMoreRef = useRef(true);
  const datasetLoadingMoreRef = useRef(false);

  useEffect(() => {
    loadSaved();
    loadCommunity();
    loadDataset(true);
  }, []);

  const loadSaved = async () => {
    try {
      const res = await apiClient.get('/social/recipes/saved');
      setSaved(new Set(res.data.map((r: any) => r.id)));
    } catch { /* silent */ }
  };

  const loadCommunity = async () => {
    setCommunityLoading(true);
    try {
      const res = await apiClient.get('/posts');
      setCommunityPosts(res.data);
    } catch { /* silent */ }
    finally { setCommunityLoading(false); }
  };

  const loadDataset = useCallback(async (reset = false) => {
    if (!reset && (datasetLoadingMoreRef.current || !datasetHasMoreRef.current)) return;
    const currentPage = reset ? 1 : datasetPageRef.current;
    reset ? setDatasetLoading(true) : setDatasetLoadingMore(true);
    datasetLoadingMoreRef.current = true;

    try {
      const res = await apiClient.get('/recipes', { params: { page: currentPage, limit: 14, dataset_only: true } });
      const data: DatasetRecipe[] = res.data;
      const more = data.length === 14;
      datasetHasMoreRef.current = more;
      if (!reset) datasetPageRef.current = currentPage + 1;
      setDatasetRecipes(prev => {
        const existing = new Set(reset ? [] : prev.map(r => r.id));
        const unique = data.filter(r => !existing.has(r.id));
        return reset ? data : [...prev, ...unique];
      });
    } catch { /* silent */ }
    finally {
      setDatasetLoading(false);
      setDatasetLoadingMore(false);
      setRefreshing(false);
      datasetLoadingMoreRef.current = false;
    }
  }, []);

  const onRefresh = () => {
    setRefreshing(true);
    datasetPageRef.current = 1;
    datasetHasMoreRef.current = true;
    loadCommunity();
    loadDataset(true);
  };

  const toggleSave = async (recipeId: number) => {
    try {
      const res = await apiClient.post(`/social/recipes/${recipeId}/save`);
      const { saved: isSaved, saves_count } = res.data;
      setSaved(prev => {
        const next = new Set(prev);
        isSaved ? next.add(recipeId) : next.delete(recipeId);
        return next;
      });
      setCommunityPosts(prev => prev.map(p =>
        p.recipe.id === recipeId
          ? { ...p, recipe: { ...p.recipe, saves_count } }
          : p
      ));
    } catch { /* silent */ }
  };

  // Search by recipe name, caption, author (with or without @) and cuisine.
  // Every word must match somewhere, so "ayam khairulaming" narrows to his ayam posts.
  const query = search.trim().toLowerCase().replace(/^@/, '');
  const filteredCommunity = useMemo(() => {
    if (!query) return communityPosts;
    const words = query.split(/\s+/);
    return communityPosts.filter(p => {
      const text = [p.recipe?.title, p.caption, p.posted_by?.username, p.recipe?.cuisine]
        .filter(Boolean).join(' ').toLowerCase();
      return words.every(w => text.includes(w.replace(/^@/, '')));
    });
  }, [communityPosts, query]);

  const filteredDataset = useMemo(() => {
    if (!query) return datasetRecipes;
    const q = query;
    return datasetRecipes.filter(r => r.title.toLowerCase().includes(q));
  }, [datasetRecipes, query]);

  const feedData: FeedItem[] = useMemo(() => {
    const items: FeedItem[] = [];

    if (filteredCommunity.length === 0 && !communityLoading) {
      items.push(query ? { type: 'no_results', key: 'no_results' } : { type: 'no_community', key: 'no_community' });
    } else {
      filteredCommunity.forEach(p =>
        items.push({ type: 'community_post', post: p, key: `cp_${p.id}` })
      );
    }

    // if (filteredDataset.length > 0) {
    //   items.push({ type: 'section_header', title: 'From Our Collection', key: 'dataset_header' });
    //   for (let i = 0; i < filteredDataset.length; i += 2) {
    //     items.push({
    //       type: 'dataset_row',
    //       left: filteredDataset[i],
    //       right: filteredDataset[i + 1],
    //       key: `dr_${filteredDataset[i].id}`,
    //     });
    //   }
    // }

    return items;
  }, [filteredCommunity, filteredDataset, communityLoading, query]);

  const renderCommunityPost = (post: CommunityPost) => {
    const { recipe, posted_by, caption, created_at } = post;
    const isSaved = saved.has(recipe.id);
    const total = (recipe.prep_time ?? 0) + (recipe.cook_time ?? 0);
    const openRecipe = () => navigation.navigate('RecipeDetail', { recipeId: recipe.id });
    return (
      <View style={{ paddingHorizontal: space.l, paddingTop: space.xl, paddingBottom: space.l, borderTopWidth: 1, borderTopColor: color.hairline }}>
        {/* Author */}
        <Pressable
          onPress={() => navigation.navigate('PublicProfile', { userId: posted_by.id })}
          accessibilityLabel={`Open ${posted_by.username}'s profile`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, marginBottom: space.m }}
        >
          <Avatar name={posted_by.username} size={32} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '500' }}>{posted_by.username}</Text>
            <Text style={{ fontSize: 12, color: color.textMuted }}>
              <Text mono style={{ fontSize: 12, color: color.textMuted }}>{timeAgo(created_at)}</Text>
              {recipe.cuisine ? ` · ${recipe.cuisine}` : ''}
            </Text>
          </View>
        </Pressable>

        {/* Photo */}
        <Pressable onPress={openRecipe} style={({ pressed }) => ({ opacity: pressed ? 0.9 : 1 })}>
          {recipe.image_url ? (
            <Image source={{ uri: recipe.image_url }} style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: radius.card }} resizeMode="cover" />
          ) : (
            <View style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: radius.card, backgroundColor: color.raised, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="restaurant-outline" size={icon.l} color={color.textDisabled} />
            </View>
          )}
        </Pressable>

        {/* Info */}
        <Pressable onPress={openRecipe} style={{ marginTop: space.m }}>
          <Text style={{ fontSize: 17, lineHeight: 22, fontWeight: '600' }} numberOfLines={2}>{recipe.title}</Text>
        </Pressable>
        {caption ? (
          <Text style={{ fontSize: 15, lineHeight: 22, color: color.textSecondary, marginTop: space.xs }} numberOfLines={3}>{caption}</Text>
        ) : null}

        {/* Actions + meta */}
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.m, marginLeft: -space.s }}>
          <Pressable
            onPress={() => toggleSave(recipe.id)}
            accessibilityLabel={isSaved ? 'Unsave' : 'Save'}
            style={({ pressed }) => [actionBtn, pressed && { backgroundColor: color.raised }]}
          >
            <Ionicons name={isSaved ? 'heart' : 'heart-outline'} size={icon.m} color={isSaved ? color.accent : color.textSecondary} />
            <Text mono style={{ fontSize: 13, color: isSaved ? color.accent : color.textSecondary }}>{recipe.saves_count}</Text>
          </Pressable>
          <Pressable onPress={openRecipe} accessibilityLabel="Comments" style={({ pressed }) => [actionBtn, pressed && { backgroundColor: color.raised }]}>
            <Ionicons name="chatbubble-outline" size={18} color={color.textSecondary} />
            <Text mono style={{ fontSize: 13, color: color.textSecondary }}>{recipe.comments_count}</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
          {total > 0 && (
            <Text mono style={{ fontSize: 12, color: color.textMuted }}>
              {total} min{recipe.difficulty ? ` · ${recipe.difficulty}` : ''}
            </Text>
          )}
        </View>
      </View>
    );
  };

  // const renderDatasetCard = (recipe: DatasetRecipe, isLeft: boolean) => (
  //   <TouchableOpacity
  //     style={{ flex: 1, margin: 6, borderRadius: 14, overflow: 'hidden', backgroundColor: '#fff', borderWidth: 1, borderColor: '#e5e7eb', elevation: 2 }}
  //     onPress={() => navigation.navigate('RecipeDetail', { recipeId: recipe.id })}
  //     activeOpacity={0.9}
  //   >
  //     <View style={{ position: 'relative' }}>
  //       <Image
  //         source={{ uri: recipe.image_url || 'https://placehold.co/300x200/FE6B36/white?text=Recipe' }}
  //         style={{ width: '100%', height: isLeft ? 130 : 110 }}
  //         resizeMode="cover"
  //       />
  //       {/* Community badge for any user-posted recipe that slips into dataset results */}
  //       {recipe.contributor_id ? (
  //         <View style={{ position: 'absolute', top: 6, left: 6, backgroundColor: '#FE6B36', borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 }}>
  //           <Text style={{ color: 'white', fontSize: 8, fontWeight: '800', letterSpacing: 0.5 }}>COMMUNITY</Text>
  //         </View>
  //       ) : null}
  //     </View>
  //     <View style={{ padding: 8 }}>
  //       <Text style={{ fontWeight: '700', fontSize: 12, color: '#111827' }} numberOfLines={2}>{recipe.title}</Text>
  //       <Text style={{ fontSize: 10, color: '#9ca3af', marginTop: 3 }}>
  //         {(recipe.prep_time ?? 0) + (recipe.cook_time ?? 0) > 0
  //           ? `${(recipe.prep_time ?? 0) + (recipe.cook_time ?? 0)} min`
  //           : recipe.cuisine ?? 'Recipe'}
  //       </Text>
  //     </View>
  //   </TouchableOpacity>
  // );

  const renderItem = ({ item }: { item: FeedItem }) => {
    switch (item.type) {
      case 'community_post':
        return renderCommunityPost(item.post);
      case 'no_community':
        return (
          <View style={{ alignItems: 'center', paddingBottom: space.xxl }}>
            <Empty icon="people-outline" title="No community recipes yet" body="Share something you cooked this week" />
            <Button title="Share a recipe" size="m" onPress={() => navigation.navigate('Post')} />
          </View>
        );
      case 'no_results':
        return (
          <View style={{ alignItems: 'center', paddingBottom: space.xxl }}>
            <Empty icon="search-outline" title={`No posts match “${search.trim()}”`} body="Try a recipe name, an ingredient in the title, or a username" />
            <Button title="Clear search" variant="secondary" size="m" onPress={() => setSearch('')} />
          </View>
        );
      case 'section_header':
        return (
          <Text style={{ fontSize: 20, lineHeight: 26, fontWeight: '600', paddingHorizontal: space.l, paddingTop: space.xxl, paddingBottom: space.m }}>
            {item.title}
          </Text>
        );
      // case 'dataset_row':
      //   return (
      //     <View style={{ flexDirection: 'row', paddingHorizontal: 10 }}>
      //       {renderDatasetCard(item.left, true)}
      //       {item.right ? renderDatasetCard(item.right, false) : <View style={{ flex: 1, margin: 6 }} />}
      //     </View>
      //   );
      default:
        return null;
    }
  };

  const listHeader = useCallback(() => (
    <View>
      {communityLoading && (
        <View style={{ paddingHorizontal: space.l, paddingBottom: space.m, flexDirection: 'row', alignItems: 'center', gap: space.s }}>
          <ActivityIndicator size="small" color={color.textMuted} />
          <Text style={{ fontSize: 13, color: color.textMuted }}>Loading posts</Text>
        </View>
      )}
    </View>
  ), [communityLoading]);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
      {/* Header + search — outside FlatList so the keyboard never dismisses */}
      <View style={{ paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: space.l }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.l }}>
          <View>
            <Text style={{ fontSize: 28, lineHeight: 34, fontWeight: '500' }}>Community</Text>
            <Text style={{ fontSize: 13, color: color.textSecondary, marginTop: 2 }}>Recipes shared by home cooks</Text>
          </View>
          <Button title="Share" icon="add" variant="secondary" size="m" onPress={() => navigation.navigate('Post')} style={{ height: 36, paddingHorizontal: space.m }} />
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, height: 44, backgroundColor: color.raised, borderRadius: radius.control, paddingHorizontal: space.m }}>
          <Ionicons name="search-outline" size={18} color={color.textMuted} />
          <TextInput
            style={{ flex: 1, fontSize: 15, height: 44 }}
            placeholder="Search recipes or people"
            value={search}
            onChangeText={setSearch}
            autoCapitalize="none"
            autoCorrect={false}
          />
          {search ? (
            <Pressable onPress={() => setSearch('')} hitSlop={8} accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={color.textMuted} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <FlatList
        ref={listRef}
        data={feedData}
        keyboardShouldPersistTaps="handled"
        keyExtractor={item => item.key}
        renderItem={renderItem}
        ListHeaderComponent={listHeader}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={color.textMuted} />}
        onEndReached={() => !query && loadDataset()}
        onEndReachedThreshold={0.4}
        contentContainerStyle={{ paddingBottom: space.xxl }}
        ListFooterComponent={
          datasetLoading && !communityLoading ? (
            <View style={{ padding: space.xxl, alignItems: 'center' }}>
              <ActivityIndicator color={color.textMuted} />
            </View>
          ) : datasetLoadingMore ? (
            <ActivityIndicator color={color.textMuted} style={{ paddingVertical: space.l }} />
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

const actionBtn = {
  flexDirection: 'row' as const, alignItems: 'center' as const, gap: 6,
  height: 36, paddingHorizontal: space.s, borderRadius: radius.control,
};
