// Followers / Following list for any user (own profile or someone else's).
// Reads /social/users/{id}/followers and /following, the same lists the web uses.
import React, { useCallback, useEffect, useState } from 'react';
import { View, FlatList, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import apiClient from '../api/apiClient';
import { Text, Button, Empty, Pressable, Avatar } from '../ui';
import { color, space, icon } from '../theme';

type UserMini = { id: number; username: string; avatar_url: string | null; bio: string | null };
type Mode = 'followers' | 'following';

export default function FollowListScreen({ route, navigation }: any) {
  const { userId, username, mode: startMode } = route.params as { userId: number; username: string; mode: Mode };
  const [mode, setMode] = useState<Mode>(startMode);
  const [people, setPeople] = useState<UserMini[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async (which: Mode) => {
    try {
      const res = await apiClient.get(`/social/users/${userId}/${which}`);
      setPeople(res.data);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => { setLoading(true); load(mode); }, [mode, load]);

  const Tab = ({ value, label }: { value: Mode; label: string }) => {
    const on = mode === value;
    return (
      <Pressable
        onPress={() => setMode(value)}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        style={{ height: 44, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: on ? color.accent : 'transparent', marginBottom: -1 }}
      >
        <Text style={{ fontSize: 15, fontWeight: '500', color: on ? color.text : color.textMuted }}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', height: 56, paddingHorizontal: space.s, gap: space.xs }}>
        <Pressable onPress={() => navigation.goBack()} accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="arrow-back" size={icon.l} color={color.textSecondary} />
        </Pressable>
        <Text style={{ fontSize: 17, fontWeight: '600' }} numberOfLines={1}>{username}</Text>
      </View>
      <View style={{ flexDirection: 'row', paddingHorizontal: space.l, gap: space.xl, borderBottomWidth: 1, borderColor: color.hairline }}>
        <Tab value="followers" label="Followers" />
        <Tab value="following" label="Following" />
      </View>

      {loading ? (
        <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator color={color.textMuted} /></View>
      ) : error ? (
        <View style={{ padding: space.xxl, alignItems: 'center', gap: space.l }}>
          <Text style={{ fontSize: 15, fontWeight: '500' }}>Couldn’t load this list</Text>
          <Button title="Try again" variant="secondary" onPress={() => { setLoading(true); load(mode); }} />
        </View>
      ) : (
        <FlatList
          data={people}
          keyExtractor={p => String(p.id)}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(mode); }} tintColor={color.textMuted} />}
          ListEmptyComponent={
            <Empty
              icon="people-outline"
              title={mode === 'followers' ? 'No followers yet' : 'Not following anyone yet'}
              body={mode === 'followers' ? 'People who follow this cook will show here' : 'Cooks this person follows will show here'}
            />
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => navigation.push('PublicProfile', { userId: item.id })}
              accessibilityLabel={`Open ${item.username}'s profile`}
              style={({ pressed }) => ({
                flexDirection: 'row', alignItems: 'center', gap: space.m, paddingHorizontal: space.l, paddingVertical: space.m,
                backgroundColor: pressed ? color.raised : 'transparent', borderBottomWidth: 1, borderBottomColor: color.hairline,
              })}
            >
              <Avatar name={item.username} size={44} uri={item.avatar_url} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 15, fontWeight: '500' }}>{item.username}</Text>
                {item.bio ? <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }} numberOfLines={1}>{item.bio}</Text> : null}
              </View>
              <Ionicons name="chevron-forward" size={icon.m} color={color.textMuted} />
            </Pressable>
          )}
        />
      )}
    </SafeAreaView>
  );
}
