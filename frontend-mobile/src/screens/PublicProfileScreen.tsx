import React, { useState, useCallback, useEffect } from 'react';
import {
  View, FlatList, Image, ActivityIndicator, Alert, Dimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import apiClient from '../api/apiClient';
import { Text, Button, Avatar, Empty, Pressable } from '../ui';
import { color, space, radius, icon } from '../theme';

const CARD_W = (Dimensions.get('window').width - space.l * 2 - space.m) / 2;

type ProfileData = {
  id: number; username: string; bio: string | null; avatar_url: string | null;
  recipes_count: number; followers_count: number; following_count: number;
  is_following: boolean;
};
type Recipe = {
  id: number; title: string; image_url: string | null;
  cuisine: string | null; prep_time: number | null; cook_time: number | null;
  saves_count: number; comments_count: number;
};

export default function PublicProfileScreen({ route, navigation }: any) {
  const { userId } = route.params;

  const [profile, setProfile]   = useState<ProfileData | null>(null);
  const [recipes, setRecipes]   = useState<Recipe[]>([]);
  const [loading, setLoading]   = useState(true);
  const [followLoading, setFollowLoading] = useState(false);

  // Redirect to own profile if user navigates to their own page
  useEffect(() => {
    AsyncStorage.getItem('user').then(raw => {
      if (raw) {
        const me = JSON.parse(raw);
        if (me.id === userId) navigation.getParent()?.navigate('Profile');
      }
    });
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      Promise.all([
        apiClient.get(`/social/users/${userId}/profile`),
        apiClient.get(`/social/users/${userId}/recipes`),
      ]).then(([profileRes, recipesRes]) => {
        setProfile(profileRes.data);
        setRecipes(recipesRes.data);
      }).catch(() => {
        Alert.alert('Error', 'Could not load profile.');
        navigation.goBack();
      }).finally(() => setLoading(false));
    }, [userId])
  );

  const handleFollow = async () => {
    if (!profile || followLoading) return;
    setFollowLoading(true);
    try {
      if (profile.is_following) {
        await apiClient.delete(`/social/users/${userId}/follow`);
        setProfile({ ...profile, is_following: false, followers_count: profile.followers_count - 1 });
      } else {
        await apiClient.post(`/social/users/${userId}/follow`);
        setProfile({ ...profile, is_following: true, followers_count: profile.followers_count + 1 });
      }
    } catch { /* silent */ }
    finally { setFollowLoading(false); }
  };

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: color.bg }}>
        <ActivityIndicator color={color.textMuted} />
      </View>
    );
  }

  if (!profile) return null;

  const renderRecipe = ({ item }: { item: Recipe }) => {
    const total = (item.prep_time ?? 0) + (item.cook_time ?? 0);
    return (
      <Pressable
        onPress={() => navigation.navigate('RecipeDetail', { recipeId: item.id })}
        style={({ pressed }) => ({ width: CARD_W, marginBottom: space.xxl, opacity: pressed ? 0.85 : 1 })}
      >
        <View style={{ borderRadius: radius.card, overflow: 'hidden', backgroundColor: color.raised }}>
          {item.image_url ? (
            <Image source={{ uri: item.image_url }} style={{ width: '100%', aspectRatio: 1 }} resizeMode="cover" />
          ) : (
            <View style={{ width: '100%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="restaurant-outline" size={icon.l} color={color.textDisabled} />
            </View>
          )}
        </View>
        <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '500', marginTop: space.s }} numberOfLines={2}>{item.title}</Text>
        <Text mono style={{ fontSize: 12, color: color.textMuted, marginTop: 2 }}>
          {total > 0 ? `${total} min · ` : ''}{item.saves_count} saves
        </Text>
      </Pressable>
    );
  };

  const stats = [
    { label: 'Recipes', value: profile.recipes_count },
    { label: 'Followers', value: profile.followers_count },
    { label: 'Following', value: profile.following_count },
  ];

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', height: 56, paddingHorizontal: space.s }}>
        <Pressable onPress={() => navigation.goBack()} accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={icon.l} color={color.textSecondary} />
        </Pressable>
      </View>

      <FlatList
        data={recipes}
        numColumns={2}
        keyExtractor={item => item.id.toString()}
        renderItem={renderRecipe}
        columnWrapperStyle={{ gap: space.m, paddingHorizontal: space.l }}
        contentContainerStyle={{ paddingBottom: space.xxl }}
        ListHeaderComponent={
          <View style={{ paddingHorizontal: space.l, paddingBottom: space.xxl }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.l }}>
              <Avatar name={profile.username} size={64} uri={profile.avatar_url} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 24, lineHeight: 30, fontWeight: '500' }} numberOfLines={1}>{profile.username}</Text>
                {profile.bio ? (
                  <Text style={{ fontSize: 15, lineHeight: 22, color: color.textSecondary, marginTop: 2 }}>{profile.bio}</Text>
                ) : null}
              </View>
            </View>

            <View style={{ flexDirection: 'row', marginTop: space.xxl }}>
              {stats.map(st => {
                const mode = st.label === 'Followers' ? 'followers' : st.label === 'Following' ? 'following' : null;
                const body = (
                  <>
                    <Text mono style={{ fontSize: 20, fontWeight: '500' }}>{st.value}</Text>
                    <Text style={{ fontSize: 13, color: mode ? color.accent : color.textMuted, marginTop: 2 }}>{st.label}</Text>
                  </>
                );
                return mode ? (
                  <Pressable
                    key={st.label}
                    onPress={() => navigation.navigate('FollowList', { userId: userId, username: profile.username, mode })}
                    accessibilityRole="button"
                    accessibilityLabel={`${st.value} ${st.label.toLowerCase()}, show list`}
                    style={{ flex: 1 }}
                  >{body}</Pressable>
                ) : <View key={st.label} style={{ flex: 1 }}>{body}</View>;
              })}
            </View>

            <Button
              title={profile.is_following ? 'Following' : 'Follow'}
              icon={profile.is_following ? 'checkmark' : undefined}
              variant={profile.is_following ? 'secondary' : 'primary'}
              size="m"
              loading={followLoading}
              onPress={handleFollow}
              style={{ marginTop: space.xl }}
            />

            {recipes.length > 0 && (
              <Text style={{ fontSize: 20, lineHeight: 26, fontWeight: '600', marginTop: space.xxxl }}>Recipes</Text>
            )}
          </View>
        }
        ListEmptyComponent={<Empty icon="restaurant-outline" title="No recipes posted yet" />}
      />
    </SafeAreaView>
  );
}
