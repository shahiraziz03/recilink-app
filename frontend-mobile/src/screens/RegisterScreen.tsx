import React, { useState } from 'react';
import { View, Pressable, Alert, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import apiClient from '../api/apiClient';
import { Text, TextInput, Button, Field, inputStyle } from '../ui';
import { color, space } from '../theme';
import { PasswordInput } from './LoginScreen';

export default function RegisterScreen({ navigation }: any) {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleRegister = async () => {
    if (!username || !email || !password || !confirmPassword) {
      Alert.alert('Fill in every field', 'All four fields are needed to create an account.');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      Alert.alert('Check your email', 'That doesn’t look like an email address.');
      return;
    }

    if (password.length < 8) {
      Alert.alert('Password too short', 'Use at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      Alert.alert('Passwords don’t match', 'Type the same password twice.');
      return;
    }

    setLoading(true);
    try {
      await apiClient.post('/auth/register', {
        username,
        email,
        password,
      });

      Alert.alert('Account created', 'Sign in with your new account.', [
        { text: 'OK', onPress: () => navigation.reset({ index: 0, routes: [{ name: 'Login' }] }) }
      ]);
    } catch (error: any) {
      const detail = error.response?.data?.detail;
      let msg = 'Check your connection and try again.';
      if (typeof detail === 'string') {
        msg = detail;
      } else if (Array.isArray(detail)) {
        msg = detail.map((e: any) => e.msg).join('\n');
      }
      Alert.alert('Couldn’t create account', msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: color.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, paddingHorizontal: space.xxl, paddingTop: space.l, paddingBottom: space.xxl }} keyboardShouldPersistTaps="handled">
          <Text style={{ fontSize: 20, fontWeight: '600' }}>ReciLink</Text>

          <View style={{ flex: 1, justifyContent: 'center', paddingVertical: space.huge }}>
            <Text style={{ fontSize: 32, lineHeight: 38, fontWeight: '500' }}>Create an account</Text>
            <Text style={{ fontSize: 17, lineHeight: 24, color: color.textSecondary, marginTop: space.s, marginBottom: space.xxxl }}>
              Save recipes, keep a pantry and follow other home cooks
            </Text>

            <Field label="Username">
              <TextInput style={inputStyle} placeholder="e.g. aisyah_masak" autoCapitalize="none" autoCorrect={false} value={username} onChangeText={setUsername} />
            </Field>

            <Field label="Email">
              <TextInput style={inputStyle} placeholder="you@example.com" autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} />
            </Field>

            <Field label="Password">
              <PasswordInput value={password} onChangeText={setPassword} placeholder="At least 8 characters" />
            </Field>

            <Field label="Confirm password" style={{ marginBottom: space.xxl }}>
              <PasswordInput value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Type it again" />
            </Field>

            <Button title="Create account" loading={loading} onPress={handleRegister} />
          </View>

          <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: space.xs }}>
            <Text style={{ fontSize: 15, color: color.textSecondary }}>Already have an account?</Text>
            <Pressable onPress={() => navigation.reset({ index: 0, routes: [{ name: 'Login' }] })} hitSlop={8}>
              <Text style={{ fontSize: 15, fontWeight: '500', color: color.accent }}>Sign in</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
