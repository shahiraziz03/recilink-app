import React, { useState } from 'react';
import {
  View, ScrollView, Image, Alert, KeyboardAvoidingView, Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import apiClient from '../api/apiClient';
import { uploadImage } from '../api/upload';
import { Text, TextInput, Button, Field, Dropdown, inputStyle, multilineStyle, Pressable } from '../ui';
import { color, space, radius, icon } from '../theme';

const CUISINES = ['Malaysian', 'Western', 'Thai', 'Chinese', 'Japanese & Korean', 'Indian', 'Indonesian', 'Middle Eastern', 'Vietnamese'];
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];

export default function PostScreen({ navigation }: any) {
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [caption, setCaption] = useState('');
  const [description, setDescription] = useState('');
  const [cuisine, setCuisine] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [prepTime, setPrepTime] = useState('');
  const [cookTime, setCookTime] = useState('');
  const [servings, setServings] = useState('');
  const [ingredients, setIngredients] = useState<string[]>(['', '']);
  const [steps, setSteps] = useState<string[]>(['']);
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  const pickImage = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') { Alert.alert('Permission needed', 'Allow photo access to add a cover photo.'); return; }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [4, 3], quality: 0.8 });
    if (!result.canceled) setImageUri(result.assets[0].uri);
  };

  const addIngredient = () => setIngredients(prev => [...prev, '']);
  const updateIngredient = (i: number, val: string) => setIngredients(prev => prev.map((x, idx) => idx === i ? val : x));
  const removeIngredient = (i: number) => setIngredients(prev => prev.filter((_, idx) => idx !== i));

  const addStep = () => setSteps(prev => [...prev, '']);
  const updateStep = (i: number, val: string) => setSteps(prev => prev.map((x, idx) => idx === i ? val : x));
  const removeStep = (i: number) => setSteps(prev => prev.filter((_, idx) => idx !== i));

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

  const handlePost = async () => {
    if (!title.trim()) { Alert.alert('Add a recipe name', 'Every recipe needs a name.'); return; }
    const cleanIngredients = ingredients.filter(i => i.trim());
    const cleanSteps = steps.filter(s => s.trim());
    if (cleanIngredients.length === 0) { Alert.alert('Add an ingredient', 'List at least one ingredient.'); return; }
    if (cleanSteps.length === 0) { Alert.alert('Add a step', 'Write at least one step.'); return; }
    if (!imageUri) { Alert.alert('Add a cover photo', 'A photo helps others decide what to cook.'); return; }
    // Required before posting (FR30)
    const missingFields = [
      !cuisine && 'cuisine', !difficulty && 'difficulty',
      !(parseInt(prepTime) >= 0) && 'prep time', !(parseInt(cookTime) >= 0) && 'cook time',
    ].filter(Boolean);
    if (missingFields.length) {
      Alert.alert('A few details missing', `Add the ${missingFields.join(', ')} so others know what to expect.`);
      return;
    }

    setLoading(true);
    try {
      // Step 0 — upload the photo to Cloudinary so everyone can see it (FR29)
      let photoUrl: string;
      try {
        photoUrl = await uploadImage(imageUri);
      } catch {
        Alert.alert('Couldn’t upload the photo', 'Check your connection and try again.');
        return;
      }

      // Step 1 — create the recipe record
      const recipeRes = await apiClient.post('/recipes', {
        title: title.trim(),
        description: description.trim() || null,
        cuisine: cuisine || null,
        difficulty: difficulty || null,
        prep_time: prepTime ? parseInt(prepTime) : null,
        cook_time: cookTime ? parseInt(cookTime) : null,
        servings: servings ? parseInt(servings) : 4,
        ingredients: cleanIngredients,
        steps: cleanSteps,
        tags,
        image_url: photoUrl,
      });

      // Step 2 — create the community post linked to that recipe
      await apiClient.post('/posts', {
        recipe_id: recipeRes.data.id,
        caption: caption.trim() || null,
        cover_photo_url: photoUrl,
      });

      setImageUri(null);
      setTitle('');
      setCaption('');
      setDescription('');
      setCuisine('');
      setDifficulty('');
      setPrepTime('');
      setCookTime('');
      setServings('');
      setIngredients(['', '']);
      setSteps(['']);
      setTagInput('');
      setTags([]);
      Alert.alert('Recipe shared', 'It’s now in the community feed.', [
        { text: 'OK', onPress: () => navigation.navigate('Community') }
      ]);
    } catch (e: any) {
      Alert.alert('Couldn’t share recipe', e.response?.data?.detail || 'Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const SectionHead = ({ title, action, onAction }: { title: string; action: string; onAction: () => void }) => (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: space.l, marginBottom: space.m }}>
      <Text style={{ fontSize: 20, lineHeight: 26, fontWeight: '600' }}>{title}</Text>
      <Pressable onPress={onAction} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
        <Ionicons name="add" size={icon.s} color={color.accent} />
        <Text style={{ fontSize: 14, color: color.accent }}>{action}</Text>
      </Pressable>
    </View>
  );

  // Number with its unit inside the box, so the placeholder never reads as a value
  const numberField = (label: string, value: string, set: (v: string) => void, unit: string) => (
    <Field label={label} style={{ flex: 1 }}>
      <View style={[inputStyle, { flexDirection: 'row', alignItems: 'center', paddingRight: space.m }]}>
        <TextInput
          value={value}
          onChangeText={set}
          placeholder="–"
          keyboardType="number-pad"
          maxLength={3}
          style={{ flex: 1, height: 46, fontSize: 15, fontFamily: 'mono', textAlignVertical: 'center' }}
        />
        <Text style={{ fontSize: 14, color: color.textMuted }}>{unit}</Text>
      </View>
    </Field>
  );

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ flexDirection: 'row', alignItems: 'center', height: 56, paddingHorizontal: space.s, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
          <Pressable onPress={() => navigation.goBack()} accessibilityLabel="Close" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="close" size={icon.l} color={color.textSecondary} />
          </Pressable>
          <Text style={{ fontSize: 17, fontWeight: '600', marginLeft: space.xs }}>Share a recipe</Text>
        </View>

        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: space.l, paddingBottom: space.huge }}>
          {/* Cover photo */}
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
                <Text style={{ fontSize: 13, color: color.textMuted, marginTop: 2 }}>A photo of the finished dish works best</Text>
              </>
            )}
          </Pressable>

          <Field label="Recipe name">
            <TextInput value={title} onChangeText={setTitle} placeholder="e.g. Nasi lemak with sambal bilis" style={inputStyle} />
          </Field>

          <Field label="Caption" hint="Shown under the title in the community feed">
            <TextInput value={caption} onChangeText={setCaption} placeholder="e.g. Crispy anchovies, sambal not too sweet" style={inputStyle} />
          </Field>

          <Field label="Description" hint="Shown on the recipe page">
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Where it’s from, why you love it, any tips"
              multiline
              style={[multilineStyle, { minHeight: 104 }]}
            />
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
            {numberField('Prep', prepTime, setPrepTime, 'min')}
            {numberField('Cook', cookTime, setCookTime, 'min')}
            {numberField('Serves', servings, setServings, 'pax')}
          </View>

          <SectionHead title="Ingredients" action="Add" onAction={addIngredient} />
          {ingredients.map((ing, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, marginBottom: space.s }}>
              <TextInput
                value={ing}
                onChangeText={val => updateIngredient(i, val)}
                placeholder={i === 0 ? 'e.g. 4 ulas bawang putih' : 'Ingredient and amount'}
                style={[inputStyle, { flex: 1 }]}
              />
              <Pressable onPress={() => removeIngredient(i)} accessibilityLabel="Remove ingredient" style={{ width: 44, height: 48, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="trash-outline" size={18} color={color.textMuted} />
              </Pressable>
            </View>
          ))}

          <SectionHead title="Steps" action="Add" onAction={addStep} />
          {steps.map((step, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.s, marginBottom: space.s }}>
              <Text mono style={{ width: 24, fontSize: 14, lineHeight: 48, color: color.textMuted }}>
                {String(i + 1).padStart(2, '0')}
              </Text>
              <TextInput
                value={step}
                onChangeText={val => updateStep(i, val)}
                placeholder={i === 0 ? 'e.g. Tumis bawang until fragrant' : 'What happens next'}
                multiline
                style={[multilineStyle, { flex: 1 }]}
              />
              <Pressable onPress={() => removeStep(i)} accessibilityLabel="Remove step" style={{ width: 44, height: 48, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="trash-outline" size={18} color={color.textMuted} />
              </Pressable>
            </View>
          ))}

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
          <TextInput
            value={tagInput}
            onChangeText={handleTagInput}
            placeholder="e.g. pedas ayam cepat"
            style={[inputStyle, { marginBottom: space.xxxl }]}
          />

          <Button title="Share recipe" loading={loading} onPress={handlePost} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
