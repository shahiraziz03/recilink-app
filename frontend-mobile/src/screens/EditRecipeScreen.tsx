import React, { useState, useEffect } from 'react';
import {
  View, ScrollView, Image, Alert, ActivityIndicator, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import apiClient from '../api/apiClient';
import { uploadImage } from '../api/upload';
import { Text, TextInput, Button, Field, Dropdown, inputStyle, multilineStyle, Pressable } from '../ui';
import { color, space, radius, icon } from '../theme';
import ListEditor from '../components/ListEditor';

const CUISINES = ['Malaysian', 'Western', 'Thai', 'Chinese', 'Japanese & Korean', 'Indian', 'Indonesian', 'Middle Eastern', 'Vietnamese'];
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];

export default function EditRecipeScreen({ route, navigation }: any) {
  const { recipe } = route.params;

  const [imageUri, setImageUri] = useState<string | null>(recipe.image_url || null);
  const [title, setTitle] = useState(recipe.title || '');
  const [cuisine, setCuisine] = useState(recipe.cuisine || '');
  const [difficulty, setDifficulty] = useState(recipe.difficulty || '');
  const [prepTime, setPrepTime] = useState(recipe.prep_time?.toString() || '');
  const [cookTime, setCookTime] = useState(recipe.cook_time?.toString() || '');
  const [ingredients, setIngredients] = useState<string[]>(
    // all_ingredients includes salt, sugar, oil etc., which the API hides from
    // display; editing must start from the full list or saving would drop them
    (recipe.all_ingredients ?? recipe.ingredients)?.length ? (recipe.all_ingredients ?? recipe.ingredients) : ['', ''],
  );
  const [steps, setSteps] = useState<string[]>(recipe.steps?.length ? recipe.steps : ['']);
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>(recipe.tags || []);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const pickImage = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') { Alert.alert('Permission needed', 'Allow photo access to add a cover photo.'); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [4, 3], quality: 0.8 });
    if (!result.canceled) setImageUri(result.assets[0].uri);
  };

  const handleTagInput = (text: string) => {
    if (text.endsWith(' ') || text.endsWith(',')) {
      const tag = text.replace(/[, ]+$/, '').trim();
      if (tag && !tags.includes(tag)) setTags(prev => [...prev, tag]);
      setTagInput('');
    } else {
      setTagInput(text);
    }
  };

  const removeTag = (tag: string) => setTags(prev => prev.filter(t => t !== tag));

  // FR34: delete own recipe (this screen is only reachable for your own
  // recipes, FR35), with a confirmation. Deletes the recipe, its community
  // post, saves, comments and ratings (backend DELETE /recipes/{id}).
  const handleDelete = () => {
    Alert.alert(
      'Delete this recipe?',
      'It will be removed from the community, with its comments and ratings. This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete', style: 'destructive', onPress: async () => {
            setDeleting(true);
            try {
              await apiClient.delete(`/recipes/${recipe.id}`);
              navigation.goBack();
            } catch (e: any) {
              const d = e?.response?.data?.detail;
              Alert.alert('Couldn’t delete the recipe', typeof d === 'string' ? d : 'Check your connection and try again.');
            } finally {
              setDeleting(false);
            }
          },
        },
      ],
    );
  };

  const handleSave = async () => {
    if (!title.trim()) { Alert.alert('Add a recipe name', 'Every recipe needs a name.'); return; }
    const cleanIngredients = ingredients.filter(i => i.trim());
    const cleanSteps = steps.filter(s => s.trim());
    if (cleanIngredients.length === 0) { Alert.alert('Add an ingredient', 'List at least one ingredient.'); return; }
    if (cleanSteps.length === 0) { Alert.alert('Add a step', 'Write at least one step.'); return; }

    setLoading(true);
    try {
      // A newly picked photo is uploaded first; an existing URL is kept as is
      let photoUrl: string | null = null;
      if (imageUri) {
        try { photoUrl = await uploadImage(imageUri); }
        catch { Alert.alert('Couldn’t upload the photo', 'Check your connection and try again.'); return; }
      }
      await apiClient.put(`/recipes/${recipe.id}`, {
        title: title.trim(),
        cuisine: cuisine || null,
        difficulty: difficulty || null,
        prep_time: prepTime ? parseInt(prepTime) : null,
        cook_time: cookTime ? parseInt(cookTime) : null,
        ingredients: cleanIngredients,
        steps: cleanSteps,
        tags,
        image_url: photoUrl,
      });
      Alert.alert('Recipe saved', 'Your changes are live.', [
        { text: 'OK', onPress: () => navigation.goBack() }
      ]);
    } catch (e: any) {
      Alert.alert('Couldn’t save changes', e.response?.data?.detail || 'Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ flexDirection: 'row', alignItems: 'center', height: 56, paddingHorizontal: space.s, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
          <Pressable onPress={() => navigation.goBack()} accessibilityLabel="Back" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="arrow-back" size={icon.l} color={color.textSecondary} />
          </Pressable>
          <Text style={{ flex: 1, fontSize: 17, fontWeight: '600', marginLeft: space.xs }}>Edit recipe</Text>
          <Pressable onPress={handleSave} disabled={loading} hitSlop={8} style={{ paddingHorizontal: space.m, height: 44, justifyContent: 'center' }}>
            {loading ? <ActivityIndicator color={color.textMuted} /> : <Text style={{ fontSize: 15, fontWeight: '500', color: color.accent }}>Save</Text>}
          </Pressable>
        </View>

        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: space.l, paddingBottom: space.huge }}>
          <Pressable
            onPress={pickImage}
            style={({ pressed }) => ({
              borderWidth: imageUri ? 0 : 1, borderColor: color.hairlineStrong, borderStyle: 'dashed',
              borderRadius: radius.card, backgroundColor: pressed ? color.raised : color.card, aspectRatio: 4 / 3,
              alignItems: 'center', justifyContent: 'center', marginBottom: space.xxl, overflow: 'hidden',
            })}
          >
            {imageUri ? (
              <Image source={{ uri: imageUri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
            ) : (
              <>
                <Ionicons name="camera-outline" size={icon.l} color={color.textMuted} />
                <Text style={{ marginTop: space.s, fontSize: 15, fontWeight: '500' }}>Add a cover photo</Text>
              </>
            )}
          </Pressable>

          <Field label="Recipe name">
            <TextInput value={title} onChangeText={setTitle} placeholder="Recipe name" style={inputStyle} />
          </Field>

          <View style={{ flexDirection: 'row', gap: space.m }}>
            <Field label="Cuisine" style={{ flex: 1 }}>
              <Dropdown label="Choose" value={cuisine} options={CUISINES} onSelect={setCuisine} />
            </Field>
            <Field label="Difficulty" style={{ flex: 1 }}>
              <Dropdown label="Choose" value={difficulty} options={DIFFICULTIES} onSelect={setDifficulty} />
            </Field>
          </View>

          <View style={{ flexDirection: 'row', gap: space.m }}>
            <Field label="Prep, min" style={{ flex: 1 }}>
              <TextInput value={prepTime} onChangeText={setPrepTime} placeholder="–" keyboardType="number-pad" style={[inputStyle, { fontFamily: 'mono' }]} />
            </Field>
            <Field label="Cook, min" style={{ flex: 1 }}>
              <TextInput value={cookTime} onChangeText={setCookTime} placeholder="–" keyboardType="number-pad" style={[inputStyle, { fontFamily: 'mono' }]} />
            </Field>
          </View>

          <ListEditor
            title="Ingredients"
            kind="ingredient"
            items={ingredients}
            onChange={setIngredients}
            firstPlaceholder="e.g. 4 ulas bawang putih"
            placeholder="Ingredient and amount"
          />

          <ListEditor
            title="Steps"
            kind="step"
            items={steps}
            onChange={setSteps}
            firstPlaceholder="What happens in this step"
            placeholder="What happens in this step"
          />

          <Text style={{ fontSize: 20, lineHeight: 26, fontWeight: '600', marginTop: space.l, marginBottom: space.m }}>Tags</Text>
          {tags.length > 0 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s, marginBottom: space.s }}>
              {tags.map(tag => (
                <Pressable key={tag} onPress={() => removeTag(tag)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, backgroundColor: color.raised, borderRadius: radius.tag, paddingLeft: space.s, paddingRight: 6, paddingVertical: space.xs }}>
                  <Text style={{ fontSize: 13, color: color.textSecondary }}>#{tag}</Text>
                  <Ionicons name="close" size={12} color={color.textMuted} />
                </Pressable>
              ))}
            </View>
          )}
          <TextInput value={tagInput} onChangeText={handleTagInput} placeholder="e.g. pedas ayam cepat" style={[inputStyle, { marginBottom: space.xxxl }]} />

          <Button title="Save changes" loading={loading} disabled={deleting} onPress={handleSave} />
          <Button
            title="Delete recipe"
            icon="trash-outline"
            variant="ghost"
            loading={deleting}
            disabled={loading}
            onPress={handleDelete}
            style={{ marginTop: space.m }}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
