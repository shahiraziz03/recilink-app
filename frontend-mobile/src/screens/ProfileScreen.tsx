import React, { useState, useCallback, useEffect } from 'react';
import {
  View, Image, ScrollView, ActivityIndicator, Modal, Alert, Dimensions,
} from 'react-native';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import apiClient from '../api/apiClient';
import { uploadImage } from '../api/upload';
import * as ImagePicker from 'expo-image-picker';
import { Text, TextInput, Button, Avatar, Empty, Pressable } from '../ui';
import { color, space, radius, icon, font } from '../theme';

const CARD_WIDTH = (Dimensions.get('window').width - space.l * 2 - space.m) / 2;

const PROFILE_KEY = 'user_profile';
const SHOPPING_KEY = 'shopping_list';

// Graph constants (for Insights tab)
const GRAPH_RADIUS = 100;
const GRAPH_CENTER = { x: 160, y: 160 };
const SATELLITE_ANGLES = [300, 0, 60, 140, 210];
function getPos(angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: GRAPH_CENTER.x + GRAPH_RADIUS * Math.cos(rad), y: GRAPH_CENTER.y + GRAPH_RADIUS * Math.sin(rad) };
}

const decodeToken = (token: string): Partial<User> | null => {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    return { id: parseInt(payload.sub), username: payload.username, email: '' };
  } catch { return null; }
};

type User = { id: number; username: string; email: string };
type Recipe = { id: number; title: string; image_url: string | null; prep_time: number | null; cook_time: number | null; cuisine: string | null; difficulty: string | null; saves_count?: number; comments_count?: number };
type Profile = { bio: string; dietary: string[]; usual?: string[] };
type Named = { name: string; count: number };
type Stats = {
  cuisine_filter: string | null; has_data: boolean; saved_count: number; posted_count: number;
  top_ingredient: string | null; favourite_cuisine: string | null; cooking_streak: number;
  cuisines: Named[]; main_ingredients: Named[]; top_ingredients: Named[];
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const TABS = ['My Recipes', 'Collections', 'Tagged', 'Insights'];
const DIET_OPTIONS = ['Plant-Based', 'Gluten-Free', 'Vegan', 'Halal', 'Mediterranean', 'Keto', 'Vegetarian'];

export default function ProfileScreen({ navigation }: any) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile>({ bio: '', dietary: [] });
  const [myRecipes, setMyRecipes]       = useState<Recipe[]>([]);
  const [savedRecipes, setSavedRecipes] = useState<Recipe[]>([]);
  const [followersCount, setFollowersCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('My Recipes');
  const [editVisible, setEditVisible] = useState(false);
  const [editBio, setEditBio] = useState('');
  const [editDietary, setEditDietary] = useState<string[]>([]);
  const [editUsual, setEditUsual]     = useState<string[]>([]);
  const [usualInput, setUsualInput]   = useState('');
  const [cookingStreak, setCookingStreak] = useState(0);
  const [checkedInToday, setCheckedInToday] = useState(false);
  const [streakLoading, setStreakLoading] = useState(false);
  // Insights tab
  const [shoppingCount, setShoppingCount] = useState(0);
  const [topIngredient, setTopIngredient] = useState('');
  const [popularIngredients, setPopularIngredients] = useState<string[]>([]);
  const [selectedIngredient, setSelectedIngredient] = useState('');
  const [cooccurrences, setCooccurrences] = useState<{ ingredient: string; frequency: number }[]>([]);
  const [graphLoading, setGraphLoading] = useState(false);
  const [insightsLoaded, setInsightsLoaded] = useState(false);
  // Personal statistics (FR55) with a cuisine filter (FR57)
  const [dash, setDash]                 = useState<Stats | null>(null);
  const [statsCuisine, setStatsCuisine] = useState<string | null>(null);
  const [allCuisines, setAllCuisines]   = useState<Named[]>([]);
  const [statsLoading, setStatsLoading] = useState(false);
  // Account settings (FR13, FR14)
  const [editEmail, setEditEmail]       = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [avatarUrl, setAvatarUrl]       = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy]     = useState(false);
  const [currentPw, setCurrentPw]       = useState('');
  const [newPw, setNewPw]               = useState('');
  const [accountBusy, setAccountBusy]   = useState(false);

  useEffect(() => {
    if (activeTab === 'Insights' && !insightsLoaded) {
      loadInsights();
    }
  }, [activeTab]);

  const loadInsights = async () => {
    // Shopping list stats
    try {
      const shopRaw = await AsyncStorage.getItem(SHOPPING_KEY);
      const shopItems: { id: string; name: string }[] = shopRaw ? JSON.parse(shopRaw) : [];
      setShoppingCount(shopItems.length);
      if (shopItems.length > 0) setTopIngredient(shopItems[0].name);
    } catch { /* silent */ }

    loadStats(null);

    // Popular ingredients for graph
    try {
      const res = await apiClient.get('/recommendations/popular-ingredients');
      const ingredients: string[] = res.data.popular_ingredients.slice(0, 6);
      setPopularIngredients(ingredients);
      if (ingredients.length > 0) {
        setSelectedIngredient(ingredients[0]);
        loadCooccurrences(ingredients[0]);
      }
    } catch { /* silent */ }
    setInsightsLoaded(true);
  };

  const loadStats = async (cuisine: string | null) => {
    setStatsCuisine(cuisine);
    setStatsLoading(true);
    try {
      const res = await apiClient.get('/profile/stats', { params: cuisine ? { cuisine } : {} });
      setDash(res.data);
      if (!cuisine) setAllCuisines(res.data.cuisines);
    } catch { /* keep previous figures */ }
    finally { setStatsLoading(false); }
  };

  const loadCooccurrences = async (ingredient: string) => {
    setGraphLoading(true);
    try {
      const res = await apiClient.get(`/recommendations/ingredients/${ingredient}/cooccurrences`);
      setCooccurrences(res.data.cooccurrences.slice(0, 5));
    } catch {
      setCooccurrences([]);
    } finally {
      setGraphLoading(false);
    }
  };

  const selectIngredient = (ing: string) => {
    setSelectedIngredient(ing);
    loadCooccurrences(ing);
  };

  useFocusEffect(
    useCallback(() => {
      loadProfile();
      loadStreak();
    }, [])
  );

  const loadProfile = async () => {
    setLoading(true);
    try {
      const userRaw    = await AsyncStorage.getItem('user');
      const token      = await AsyncStorage.getItem('token');
      const profileRaw = await AsyncStorage.getItem(PROFILE_KEY);

      let u: User | null = userRaw ? JSON.parse(userRaw) : null;
      if (!u && token) u = decodeToken(token) as User;

      if (u) {
        setUser(u);
        const [recipesRes, savedRes, socialProfileRes] = await Promise.all([
          apiClient.get('/recipes', { params: { page: 1, limit: 50 } }),
          apiClient.get('/social/recipes/saved').catch(() => ({ data: [] })),
          apiClient.get(`/social/users/${u.id}/profile`).catch(() => ({ data: null })),
        ]);
        setMyRecipes(recipesRes.data.filter((r: any) => r.contributor_id === u!.id));
        setSavedRecipes(savedRes.data);
        if (socialProfileRes.data) {
          setFollowersCount(socialProfileRes.data.followers_count ?? 0);
          setFollowingCount(socialProfileRes.data.following_count ?? 0);
        }
      }

      if (profileRaw) setProfile(JSON.parse(profileRaw));
      apiClient.get('/profile/me').then(res => {
        const server = { bio: res.data.bio ?? '', dietary: res.data.dietary_preferences ?? [], usual: res.data.frequently_used_ingredients ?? [] };
        setProfile(server);
        AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(server));
        setUser(prev => prev ? { ...prev, email: res.data.email } : prev);
        setAvatarUrl(res.data.avatar_url ?? null);
      }).catch(() => {});
    } catch { /* silent */ }
    finally { setLoading(false); }
  };

  const loadStreak = async () => {
    try {
      const res = await apiClient.get('/profile/streak');
      setCookingStreak(res.data.cooking_streak);
      setCheckedInToday(res.data.checked_in_today);
    } catch { /* silent */ }
  };

  const handleCheckin = async () => {
    setStreakLoading(true);
    try {
      const res = await apiClient.post('/profile/checkin');
      setCookingStreak(res.data.cooking_streak);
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

  const openEdit = () => {
    setEditBio(profile.bio);
    setEditDietary([...profile.dietary]);
    setEditUsual([...(profile.usual ?? [])]);
    setUsualInput('');
    setEditEmail(user?.email ?? '');
    setEditUsername(user?.username ?? '');
    setCurrentPw('');
    setNewPw('');
    setEditVisible(true);
  };

  // Saved on the server so recommendations can respect the diet (FR17, FR19)
  const saveEdit = async () => {
    const pending = usualInput.trim();
    const usual = pending && !editUsual.some(u => u.toLowerCase() === pending.toLowerCase()) ? [...editUsual, pending] : editUsual;
    const updated = { bio: editBio, dietary: editDietary, usual };
    try {
      await apiClient.put('/profile/me', { bio: editBio, dietary_preferences: editDietary, frequently_used_ingredients: usual });
    } catch {
      Alert.alert('Couldn’t save profile', 'Check your connection and try again.');
      return;
    }
    setProfile(updated);
    await AsyncStorage.setItem(PROFILE_KEY, JSON.stringify(updated));
    setEditVisible(false);
  };

  const errorText = (e: any, fallback: string) => {
    const d = e?.response?.data?.detail;
    return typeof d === 'string' ? d : Array.isArray(d) ? 'Enter a valid email address' : fallback;
  };

  // Profile photo (FR10, FR12): picked on the phone, stored on Cloudinary
  const changePhoto = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') { Alert.alert('Permission needed', 'Allow photo access to set a profile photo.'); return; }
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.7 });
    if (picked.canceled) return;
    setAvatarBusy(true);
    try {
      const url = await uploadImage(picked.assets[0].uri);
      await apiClient.put('/profile/me', { avatar_url: url });
      setAvatarUrl(url);
    } catch {
      Alert.alert('Couldn’t update photo', 'Check your connection and try again.');
    } finally { setAvatarBusy(false); }
  };

  // Username and email (FR11, FR13)
  const accountChanged = (editEmail.trim() && editEmail.trim() !== user?.email)
    || (editUsername.trim() && editUsername.trim() !== user?.username);

  const saveAccount = async () => {
    if (!accountChanged) return;
    setAccountBusy(true);
    try {
      const res = await apiClient.put('/profile/account', {
        email: editEmail.trim() !== user?.email ? editEmail.trim() : undefined,
        username: editUsername.trim() !== user?.username ? editUsername.trim() : undefined,
      });
      const next = user ? { ...user, email: res.data.email, username: res.data.username } : user;
      setUser(next);
      if (next) AsyncStorage.setItem('user', JSON.stringify(next));
      Alert.alert('Account updated', `${res.data.username} · ${res.data.email}`);
    } catch (e) {
      Alert.alert('Couldn’t update account', errorText(e, 'Try again.'));
    } finally { setAccountBusy(false); }
  };

  const savePassword = async () => {
    if (!currentPw || newPw.length < 6) {
      Alert.alert('Check your password', 'Enter your current password and a new one of at least 6 characters.');
      return;
    }
    setAccountBusy(true);
    try {
      await apiClient.put('/profile/password', { current_password: currentPw, new_password: newPw });
      setCurrentPw('');
      setNewPw('');
      Alert.alert('Password changed', 'Use your new password next time you log in.');
    } catch (e) {
      Alert.alert('Couldn’t change password', errorText(e, 'Try again.'));
    } finally { setAccountBusy(false); }
  };

  const addUsual = () => {
    const name = usualInput.trim();
    if (name && !editUsual.some(u => u.toLowerCase() === name.toLowerCase())) setEditUsual([...editUsual, name]);
    setUsualInput('');
  };

  const toggleDiet = (tag: string) => {
    setEditDietary(prev => prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]);
  };

  const handleLogout = async () => {
    Alert.alert('Log out', 'You’ll need your password to sign back in.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Log out', style: 'destructive', onPress: async () => {
          await AsyncStorage.multiRemove(['token', 'user']);
          navigation.getParent()?.replace('Login');
        }
      },
    ]);
  };

  const removeFromSaved = async (id: number) => {
    setSavedRecipes(prev => prev.filter(r => r.id !== id));
    try { await apiClient.post(`/social/recipes/${id}/save`); } catch { /* silent */ }
  };

  const renderRecipeCard = ({ item, isSaved = false, isOwn = false }: { item: Recipe; isSaved?: boolean; isOwn?: boolean }) => {
    const total = (item.prep_time ?? 0) + (item.cook_time ?? 0);
    return (
      <Pressable
        key={item.id}
        onPress={() => navigation.navigate('Community', { screen: 'RecipeDetail', params: { recipeId: item.id } })}
        style={({ pressed }) => ({ width: CARD_WIDTH, marginBottom: space.xxl, opacity: pressed ? 0.85 : 1 })}
      >
        <View style={{ borderRadius: radius.card, overflow: 'hidden', backgroundColor: color.raised }}>
          {item.image_url ? (
            <Image source={{ uri: item.image_url }} style={{ width: '100%', aspectRatio: 1 }} resizeMode="cover" />
          ) : (
            <View style={{ width: '100%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="restaurant-outline" size={icon.l} color={color.textDisabled} />
            </View>
          )}
          {(isOwn || isSaved) && (
            <Pressable
              onPress={() => isOwn ? navigation.navigate('EditRecipe', { recipe: item }) : removeFromSaved(item.id)}
              accessibilityLabel={isOwn ? 'Edit recipe' : 'Remove from saved'}
              hitSlop={4}
              style={{ position: 'absolute', top: space.s, right: space.s, width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.92)', alignItems: 'center', justifyContent: 'center' }}
            >
              <Ionicons name={isOwn ? 'create-outline' : 'heart'} size={icon.s} color={isOwn ? color.text : color.accent} />
            </Pressable>
          )}
        </View>
        <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '500', marginTop: space.s }} numberOfLines={2}>{item.title}</Text>
        <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }}>
          {total > 0 ? <Text mono style={{ fontSize: 12, color: color.textMuted }}>{total} min</Text> : null}
          {total > 0 && item.cuisine ? ' · ' : ''}{item.cuisine ?? ''}
        </Text>
      </Pressable>
    );
  };

  const Grid = ({ data, isSaved, isOwn }: { data: Recipe[]; isSaved?: boolean; isOwn?: boolean }) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.m, paddingHorizontal: space.l, paddingTop: space.xl }}>
      {data.map(item => renderRecipeCard({ item, isSaved, isOwn }))}
    </View>
  );

  const stats = [
    { label: 'Recipes', value: myRecipes.length },
    { label: 'Followers', value: followersCount },
    { label: 'Following', value: followingCount },
    { label: 'Saved', value: savedRecipes.length },
  ];
  const maxFreq = Math.max(1, ...cooccurrences.map(c => c.frequency));

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: space.giant }}>
        {/* Identity */}
        <View style={{ paddingHorizontal: space.l, paddingTop: space.l }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.l }}>
            <Pressable onPress={changePhoto} disabled={avatarBusy} accessibilityLabel="Change profile photo" hitSlop={4}>
              <Avatar name={user?.username} size={64} uri={avatarUrl} />
              <View style={{
                position: 'absolute', right: -2, bottom: -2, width: 24, height: 24, borderRadius: 12,
                backgroundColor: color.card, borderWidth: 1, borderColor: color.hairlineStrong, alignItems: 'center', justifyContent: 'center',
              }}>
                {avatarBusy
                  ? <ActivityIndicator size="small" color={color.textMuted} />
                  : <Ionicons name="camera-outline" size={14} color={color.textSecondary} />}
              </View>
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 24, lineHeight: 30, fontWeight: '500' }} numberOfLines={1}>{user?.username ?? 'Cook'}</Text>
              {profile.bio ? (
                <Text style={{ fontSize: 15, lineHeight: 22, color: color.textSecondary, marginTop: 2 }}>{profile.bio}</Text>
              ) : (
                <Pressable onPress={openEdit} hitSlop={8}>
                  <Text style={{ fontSize: 15, color: color.accent, marginTop: 2 }}>Add a bio</Text>
                </Pressable>
              )}
            </View>
          </View>

          {/* Stats — figures in the timer face */}
          <View style={{ flexDirection: 'row', marginTop: space.xxl }}>
            {stats.map(st => (
              <View key={st.label} style={{ flex: 1 }}>
                <Text mono style={{ fontSize: 20, fontWeight: '500' }}>{st.value}</Text>
                <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }}>{st.label}</Text>
              </View>
            ))}
          </View>

          {(profile.usual ?? []).length > 0 && (
            <Text style={{ fontSize: 13, color: color.textMuted, marginTop: space.l }} numberOfLines={2}>
              Usually cooks with {(profile.usual ?? []).join(', ')}
            </Text>
          )}

          {profile.dietary.length > 0 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.xl }}>
              {profile.dietary.map(tag => (
                <View key={tag} style={{ backgroundColor: color.raised, paddingHorizontal: space.s, paddingVertical: space.xs, borderRadius: radius.tag }}>
                  <Text style={{ fontSize: 13, color: color.textSecondary }}>{tag}</Text>
                </View>
              ))}
            </View>
          )}

          {/* Streak */}
          <View style={{
            flexDirection: 'row', alignItems: 'center', gap: space.m, marginTop: space.xxl,
            padding: space.l, backgroundColor: color.card, borderRadius: radius.card, borderWidth: 1, borderColor: color.hairline,
          }}>
            <Ionicons name={checkedInToday ? 'flame' : 'flame-outline'} size={icon.l} color={checkedInToday ? color.ember : color.textMuted} />
            <View style={{ flex: 1 }}>
              <Text mono style={{ fontSize: 20, fontWeight: '500' }}>{cookingStreak} {cookingStreak === 1 ? 'day' : 'days'}</Text>
              <Text style={{ fontSize: 13, color: color.textMuted }}>Cooking streak</Text>
            </View>
            {checkedInToday ? (
              <Text style={{ fontSize: 13, color: color.positive }}>Checked in today</Text>
            ) : (
              <Button title="Check in" size="m" loading={streakLoading} onPress={handleCheckin} style={{ height: 36, paddingHorizontal: space.l }} />
            )}
          </View>

          <View style={{ flexDirection: 'row', gap: space.s, marginTop: space.m }}>
            <Button title="Edit profile" variant="secondary" size="m" style={{ flex: 1 }} onPress={openEdit} />
            <Pressable
              onPress={handleLogout}
              accessibilityLabel="Log out"
              style={({ pressed }) => ({
                width: 44, height: 44, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center',
                borderWidth: 1, borderColor: color.hairlineStrong, backgroundColor: pressed ? color.raised : color.card,
              })}
            >
              <Ionicons name="log-out-outline" size={icon.m} color={color.textSecondary} />
            </Pressable>
          </View>
        </View>

        {/* Tabs */}
        <View style={{ flexDirection: 'row', marginTop: space.xxxl, paddingHorizontal: space.l, gap: space.xl, borderBottomWidth: 1, borderColor: color.hairline }}>
          {TABS.map(tab => {
            const on = activeTab === tab;
            return (
              <Pressable
                key={tab}
                onPress={() => setActiveTab(tab)}
                style={{ height: 44, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: on ? color.accent : 'transparent', marginBottom: -1 }}
              >
                <Text style={{ fontSize: 15, fontWeight: '500', color: on ? color.text : color.textMuted }}>{tab}</Text>
              </Pressable>
            );
          })}
        </View>

        {activeTab === 'My Recipes' && (
          loading ? (
            <View style={{ padding: space.huge, alignItems: 'center' }}>
              <ActivityIndicator color={color.textMuted} />
            </View>
          ) : myRecipes.length === 0 ? (
            <View style={{ alignItems: 'center' }}>
              <Empty icon="restaurant-outline" title="No recipes posted yet" body="Recipes you share show up here" />
              <Button title="Share a recipe" size="m" onPress={() => navigation.navigate('Post')} />
            </View>
          ) : <Grid data={myRecipes} isOwn />
        )}

        {activeTab === 'Collections' && (
          savedRecipes.length === 0 ? (
            <View style={{ alignItems: 'center' }}>
              <Empty icon="heart-outline" title="No saved recipes yet" body="Tap the heart on a recipe to keep it here" />
              <Button title="Browse recipes" variant="secondary" size="m" onPress={() => navigation.navigate('Community')} />
            </View>
          ) : <Grid data={savedRecipes} isSaved />
        )}

        {activeTab === 'Tagged' && (
          <Empty icon="pricetag-outline" title="No tagged recipes" />
        )}

        {activeTab === 'Insights' && (
          <View style={{ padding: space.l, paddingTop: space.xl, gap: space.m }}>
            {/* Ingredient graph — the moment of this tab */}
            <View style={{ backgroundColor: color.card, borderRadius: radius.card, padding: space.l, borderWidth: 1, borderColor: color.hairline }}>
              <Text style={{ fontSize: 17, fontWeight: '600' }}>Ingredient pairings</Text>
              <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2, marginBottom: space.l }}>
                What each ingredient is cooked with most, across all recipes
              </Text>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s }}>
                {popularIngredients.map(ing => {
                  const on = selectedIngredient === ing;
                  return (
                    <Pressable
                      key={ing}
                      onPress={() => selectIngredient(ing)}
                      style={{
                        height: 32, paddingHorizontal: space.m, borderRadius: 8, justifyContent: 'center',
                        backgroundColor: on ? color.accentTint : color.raised,
                        borderWidth: 1, borderColor: on ? color.accent : 'transparent',
                      }}
                    >
                      <Text style={{ fontSize: 14, color: on ? color.accent : color.textSecondary }}>
                        {ing.charAt(0).toUpperCase() + ing.slice(1)}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <View style={{ alignItems: 'center', marginTop: space.s }}>
                {graphLoading ? (
                  <View style={{ height: 320, justifyContent: 'center' }}>
                    <ActivityIndicator color={color.textMuted} />
                  </View>
                ) : popularIngredients.length === 0 ? (
                  <View style={{ height: 120, justifyContent: 'center', alignItems: 'center' }}>
                    <Text style={{ color: color.textMuted, fontSize: 13 }}>No ingredient data yet</Text>
                  </View>
                ) : (
                  <Svg width={320} height={320} viewBox="0 0 320 320">
                    {cooccurrences.map((node, i) => {
                      const pos = getPos(SATELLITE_ANGLES[i] ?? i * 72);
                      return (
                        <Line key={`line-${i}`} x1={GRAPH_CENTER.x} y1={GRAPH_CENTER.y} x2={pos.x} y2={pos.y}
                          stroke={color.textDisabled} strokeWidth={1 + (node.frequency / maxFreq) * 3} strokeLinecap="round" />
                      );
                    })}
                    {cooccurrences.map((node, i) => {
                      const pos = getPos(SATELLITE_ANGLES[i] ?? i * 72);
                      const nodeR = Math.max(26, Math.min(40, 18 + node.frequency / 8));
                      return (
                        <React.Fragment key={`node-${i}`}>
                          <Circle cx={pos.x} cy={pos.y} r={nodeR} fill={color.raised} stroke={color.hairlineStrong} strokeWidth={1} />
                          <SvgText x={pos.x} y={pos.y - 2} textAnchor="middle" fontSize={11} fontFamily={font.medium} fill={color.text}>
                            {node.ingredient.length > 9 ? node.ingredient.slice(0, 8) + '…' : node.ingredient}
                          </SvgText>
                          <SvgText x={pos.x} y={pos.y + 12} textAnchor="middle" fontSize={10} fontFamily={font.mono} fill={color.textMuted}>
                            {node.frequency}
                          </SvgText>
                        </React.Fragment>
                      );
                    })}
                    <Circle cx={GRAPH_CENTER.x} cy={GRAPH_CENTER.y} r={48} fill={color.accent} />
                    <SvgText x={GRAPH_CENTER.x} y={GRAPH_CENTER.y - 2} textAnchor="middle" fontSize={13} fontFamily={font.semibold} fill={color.onAccent}>
                      {selectedIngredient.length > 10 ? selectedIngredient.slice(0, 9) + '…' : selectedIngredient}
                    </SvgText>
                    <SvgText x={GRAPH_CENTER.x} y={GRAPH_CENTER.y + 14} textAnchor="middle" fontSize={10} fontFamily={font.mono} fill="rgba(255,255,255,0.85)">
                      {cooccurrences.length} pairings
                    </SvgText>
                  </Svg>
                )}
                <Text style={{ fontSize: 12, color: color.textMuted }}>Figures count recipes that use both</Text>
              </View>
            </View>

            {/* Your cooking: statistics from saved and posted recipes */}
            <View style={{ marginTop: space.l }}>
              <Text style={{ fontSize: 17, fontWeight: '600' }}>Your cooking</Text>
              <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2, marginBottom: space.m }}>
                From the recipes you saved and posted
              </Text>
              {allCuisines.length > 1 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.s, marginBottom: space.m }}>
                  {[{ name: 'All', count: 0 }, ...allCuisines].map(c => {
                    const value = c.name === 'All' ? null : c.name;
                    const on = statsCuisine === value;
                    return (
                      <Pressable
                        key={c.name}
                        onPress={() => loadStats(value)}
                        style={{
                          height: 32, paddingHorizontal: space.m, borderRadius: 8, justifyContent: 'center',
                          backgroundColor: on ? color.accentTint : color.raised,
                          borderWidth: 1, borderColor: on ? color.accent : 'transparent',
                        }}
                      >
                        <Text style={{ fontSize: 14, color: on ? color.accent : color.textSecondary }}>
                          {c.name}{c.count ? ` ${c.count}` : ''}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}

              {statsLoading && !dash ? (
                <View style={{ height: 120, justifyContent: 'center' }}><ActivityIndicator color={color.textMuted} /></View>
              ) : !dash || !dash.has_data ? (
                <View style={[statCard, { flex: 0 }]}>
                  <Text style={{ fontSize: 15, fontWeight: '500' }}>No cooking data yet</Text>
                  <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }}>Save or post a few recipes to see your statistics here</Text>
                </View>
              ) : (
                <View style={{ gap: space.m, opacity: statsLoading ? 0.5 : 1 }}>
                  <View style={{ flexDirection: 'row', gap: space.m }}>
                    <View style={statCard}>
                      <Text style={{ fontSize: 13, color: color.textMuted }}>Saved recipes</Text>
                      <Text mono style={{ fontSize: 28, lineHeight: 34, fontWeight: '500', marginTop: space.xs }}>{dash.saved_count}</Text>
                    </View>
                    <View style={statCard}>
                      <Text style={{ fontSize: 13, color: color.textMuted }}>Recipes posted</Text>
                      <Text mono style={{ fontSize: 28, lineHeight: 34, fontWeight: '500', marginTop: space.xs }}>{dash.posted_count}</Text>
                    </View>
                  </View>
                  <View style={{ flexDirection: 'row', gap: space.m }}>
                    <View style={statCard}>
                      <Text style={{ fontSize: 13, color: color.textMuted }}>Top ingredient</Text>
                      <Text style={{ fontSize: 20, lineHeight: 30, fontWeight: '500', marginTop: space.xs }} numberOfLines={1}>
                        {dash.top_ingredient ? cap(dash.top_ingredient) : '—'}
                      </Text>
                    </View>
                    <View style={statCard}>
                      <Text style={{ fontSize: 13, color: color.textMuted }}>Favourite cuisine</Text>
                      <Text style={{ fontSize: 20, lineHeight: 30, fontWeight: '500', marginTop: space.xs }} numberOfLines={1}>
                        {dash.favourite_cuisine ?? '—'}
                      </Text>
                    </View>
                  </View>
                  {dash.main_ingredients.length > 0 && (
                    <View style={[statCard, { flex: 0 }]}>
                      <Text style={{ fontSize: 13, color: color.textMuted, marginBottom: space.s }}>What you cook most</Text>
                      {dash.main_ingredients.map(m => {
                        const max = dash.main_ingredients[0].count || 1;
                        return (
                          <View key={m.name} style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, height: 28 }}>
                            <Text style={{ width: 120, fontSize: 14 }} numberOfLines={1}>{m.name}</Text>
                            <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: color.raised }}>
                              <View style={{ width: `${(m.count / max) * 100}%`, height: 6, borderRadius: 3, backgroundColor: color.accent }} />
                            </View>
                            <Text mono style={{ width: 28, textAlign: 'right', fontSize: 13, color: color.textMuted }}>{m.count}</Text>
                          </View>
                        );
                      })}
                    </View>
                  )}
                </View>
              )}
            </View>
          </View>
        )}
      </ScrollView>

      {/* Edit profile */}
      <Modal visible={editVisible} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 56, paddingHorizontal: space.l, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
            <Pressable onPress={() => setEditVisible(false)} hitSlop={8}>
              <Text style={{ fontSize: 15, color: color.textSecondary }}>Cancel</Text>
            </Pressable>
            <Text style={{ fontSize: 17, fontWeight: '600' }}>Edit profile</Text>
            <Pressable onPress={saveEdit} hitSlop={8}>
              <Text style={{ fontSize: 15, fontWeight: '500', color: color.accent }}>Save</Text>
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={{ padding: space.xl }}>
            <Text style={fieldLabel}>Bio</Text>
            <TextInput
              value={editBio}
              onChangeText={setEditBio}
              placeholder="What do you like to cook?"
              multiline
              style={{ backgroundColor: color.card, borderWidth: 1, borderColor: color.hairlineStrong, borderRadius: radius.control, padding: space.m, fontSize: 15, minHeight: 96, textAlignVertical: 'top', marginBottom: space.xxl }}
            />

            <Text style={fieldLabel}>Dietary preferences</Text>
            <Text style={{ fontSize: 13, color: color.textMuted, marginTop: -space.xs, marginBottom: space.s }}>
              Pantry matches and grocery suggestions leave out recipes that don’t fit
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
              {DIET_OPTIONS.map(tag => {
                const active = editDietary.includes(tag);
                return (
                  <Pressable
                    key={tag}
                    onPress={() => toggleDiet(tag)}
                    style={{
                      height: 36, paddingHorizontal: space.m, borderRadius: 8, justifyContent: 'center',
                      borderWidth: 1,
                      borderColor: active ? color.accent : color.hairlineStrong,
                      backgroundColor: active ? color.accentTint : color.card,
                    }}
                  >
                    <Text style={{ fontSize: 14, color: active ? color.accent : color.textSecondary }}>{tag}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={[fieldLabel, { marginTop: space.xxxl }]}>Ingredients you use often</Text>
            <Text style={{ fontSize: 13, color: color.textMuted, marginTop: -space.xs, marginBottom: space.s }}>
              One tap to add them to your pantry
            </Text>
            <View style={{ flexDirection: 'row', gap: space.s }}>
              <TextInput
                value={usualInput}
                onChangeText={setUsualInput}
                onSubmitEditing={addUsual}
                placeholder="e.g. santan, bawang merah"
                returnKeyType="done"
                style={[accountInput, { flex: 1 }]}
              />
              <Button title="Add" variant="secondary" size="m" onPress={addUsual} disabled={!usualInput.trim()} />
            </View>
            {editUsual.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginTop: space.m }}>
                {editUsual.map(u => (
                  <Pressable
                    key={u}
                    onPress={() => setEditUsual(editUsual.filter(x => x !== u))}
                    accessibilityLabel={`Remove ${u}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, height: 32, paddingHorizontal: space.m, borderRadius: 8, backgroundColor: color.raised }}
                  >
                    <Text style={{ fontSize: 14, color: color.textSecondary }}>{u}</Text>
                    <Ionicons name="close" size={14} color={color.textMuted} />
                  </Pressable>
                ))}
              </View>
            )}

            {/* Account */}
            <Text style={[fieldLabel, { marginTop: space.xxxl }]}>Username</Text>
            <TextInput
              value={editUsername}
              onChangeText={setEditUsername}
              placeholder="username"
              autoCapitalize="none"
              autoCorrect={false}
              style={[accountInput, { marginBottom: space.l }]}
            />
            <Text style={fieldLabel}>Email</Text>
            <TextInput
              value={editEmail}
              onChangeText={setEditEmail}
              placeholder="you@example.com"
              autoCapitalize="none"
              keyboardType="email-address"
              style={accountInput}
            />
            <Button
              title="Update account"
              variant="secondary"
              size="m"
              loading={accountBusy}
              disabled={!accountChanged}
              onPress={saveAccount}
              style={{ marginTop: space.s }}
            />

            <Text style={[fieldLabel, { marginTop: space.xxl }]}>Change password</Text>
            <TextInput value={currentPw} onChangeText={setCurrentPw} placeholder="Current password" secureTextEntry style={accountInput} />
            <TextInput value={newPw} onChangeText={setNewPw} placeholder="New password, 6+ characters" secureTextEntry style={[accountInput, { marginTop: space.s }]} />
            <Button
              title="Change password"
              variant="secondary"
              size="m"
              loading={accountBusy}
              disabled={!currentPw || !newPw}
              onPress={savePassword}
              style={{ marginTop: space.s }}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const statCard = {
  flex: 1, backgroundColor: color.card, borderRadius: radius.card, padding: space.l,
  borderWidth: 1, borderColor: color.hairline,
};
const fieldLabel = { fontSize: 14, fontWeight: '500' as const, color: color.textSecondary, marginBottom: space.s };
const accountInput = {
  backgroundColor: color.card, borderWidth: 1, borderColor: color.hairlineStrong, borderRadius: radius.control,
  paddingHorizontal: space.m, height: 44, fontSize: 15,
};
