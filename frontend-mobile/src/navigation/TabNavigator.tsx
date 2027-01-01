import React from 'react';
import { Platform } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import HomeScreen from '../screens/HomeScreen';
import CommunityScreen from '../screens/CommunityScreen';
import RecipeDetailScreen from '../screens/RecipeDetailScreen';
import CookModeScreen from '../screens/CookModeScreen';
import SimilarRecipesScreen from '../screens/SimilarRecipesScreen';
import PostScreen from '../screens/PostScreen';
import ShoppingListScreen from '../screens/ShoppingListScreen';
import ProfileScreen from '../screens/ProfileScreen';
import DashboardScreen from '../screens/DashboardScreen';
import FollowListScreen from '../screens/FollowListScreen';
import EditRecipeScreen from '../screens/EditRecipeScreen';
import PublicProfileScreen from '../screens/PublicProfileScreen';
import { color, font } from '../theme';

const Tab = createBottomTabNavigator();
const HomeStack = createNativeStackNavigator();
const CommunityStack = createNativeStackNavigator();
const ProfileStack = createNativeStackNavigator();
const PantryStack = createNativeStackNavigator();

function HomeStackScreen() {
  return (
    <HomeStack.Navigator screenOptions={{ headerShown: false }}>
      <HomeStack.Screen name="HomeMain" component={HomeScreen} />
      <HomeStack.Screen name="RecipeDetail" component={RecipeDetailScreen} />
      <HomeStack.Screen name="CookMode" component={CookModeScreen} options={{ gestureEnabled: false }} />
      <HomeStack.Screen name="SimilarRecipes" component={SimilarRecipesScreen} />
      <HomeStack.Screen name="PublicProfile" component={PublicProfileScreen} />
      <HomeStack.Screen name="FollowList" component={FollowListScreen} />
    </HomeStack.Navigator>
  );
}

const TAB_BAR_HEIGHT = Platform.OS === 'ios' ? 84 : 64;

function CommunityStackScreen() {
  return (
    <CommunityStack.Navigator screenOptions={{ headerShown: false }}>
      <CommunityStack.Screen name="CommunityFeed" component={CommunityScreen} />
      <CommunityStack.Screen name="RecipeDetail" component={RecipeDetailScreen} />
      <CommunityStack.Screen name="CookMode" component={CookModeScreen} options={{ gestureEnabled: false }} />
      <CommunityStack.Screen name="SimilarRecipes" component={SimilarRecipesScreen} />
      <CommunityStack.Screen name="PublicProfile" component={PublicProfileScreen} />
      <CommunityStack.Screen name="FollowList" component={FollowListScreen} />
    </CommunityStack.Navigator>
  );
}

// Pantry gets its own stack so its recipe cards can open RecipeDetail
function PantryStackScreen() {
  return (
    <PantryStack.Navigator screenOptions={{ headerShown: false }}>
      <PantryStack.Screen name="PantryMain" component={ShoppingListScreen} />
      <PantryStack.Screen name="RecipeDetail" component={RecipeDetailScreen} />
      <PantryStack.Screen name="CookMode" component={CookModeScreen} options={{ gestureEnabled: false }} />
      <PantryStack.Screen name="SimilarRecipes" component={SimilarRecipesScreen} />
      <PantryStack.Screen name="PublicProfile" component={PublicProfileScreen} />
      <PantryStack.Screen name="FollowList" component={FollowListScreen} />
    </PantryStack.Navigator>
  );
}

function ProfileStackScreen() {
  return (
    <ProfileStack.Navigator screenOptions={{ headerShown: false }}>
      <ProfileStack.Screen name="ProfileMain" component={ProfileScreen} />
      <ProfileStack.Screen name="Dashboard" component={DashboardScreen} />
      <ProfileStack.Screen name="EditRecipe" component={EditRecipeScreen} />
      <ProfileStack.Screen name="RecipeDetail" component={RecipeDetailScreen} />
      <ProfileStack.Screen name="CookMode" component={CookModeScreen} options={{ gestureEnabled: false }} />
      <ProfileStack.Screen name="SimilarRecipes" component={SimilarRecipesScreen} />
      <ProfileStack.Screen name="PublicProfile" component={PublicProfileScreen} />
      <ProfileStack.Screen name="FollowList" component={FollowListScreen} />
    </ProfileStack.Navigator>
  );
}

export default function TabNavigator() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: color.accent,
        tabBarInactiveTintColor: color.textMuted,
        tabBarStyle: {
          backgroundColor: color.card,
          borderTopWidth: 1,
          borderTopColor: color.hairline,
          height: TAB_BAR_HEIGHT,
          paddingTop: 8,
          paddingBottom: Platform.OS === 'ios' ? 28 : 8,
        },
        tabBarLabelStyle: { fontSize: 12, fontFamily: font.medium },
        tabBarIcon: ({ focused, color }) => {
          const icons: Record<string, { active: any; inactive: any }> = {
            Home:      { active: 'home',         inactive: 'home-outline' },
            Community: { active: 'people',       inactive: 'people-outline' },
            Post:      { active: 'add-circle',   inactive: 'add-circle-outline' },
            Match:     { active: 'basket',       inactive: 'basket-outline' },
            Profile:   { active: 'person',       inactive: 'person-outline' },
          };
          const icon = icons[route.name];
          return <Ionicons name={focused ? icon.active : icon.inactive} size={22} color={color} />;
        },
      })}
    >
      <Tab.Screen name="Home"      component={HomeStackScreen} />
      <Tab.Screen name="Community" component={CommunityStackScreen} />
      <Tab.Screen name="Post"      component={PostScreen} />
      <Tab.Screen name="Match"     component={PantryStackScreen} options={{ tabBarLabel: 'Pantry' }} />
      <Tab.Screen name="Profile"   component={ProfileStackScreen} />
    </Tab.Navigator>
  );
}
