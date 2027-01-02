import React, { useState } from 'react';
import { View, Pressable, Alert, ScrollView, KeyboardAvoidingView, Platform, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import apiClient from '../api/apiClient';
import { Text, TextInput, Button, Field, inputStyle } from '../ui';
import { color, space, icon } from '../theme';

export function PasswordInput({
  value, onChangeText, placeholder,
}: { value: string; onChangeText: (v: string) => void; placeholder: string }) {
  const [show, setShow] = useState(false);
  return (
    <View style={[inputStyle, { flexDirection: 'row', alignItems: 'center', paddingVertical: 0, paddingRight: 0 }]}>
      <TextInput
        style={{ flex: 1, fontSize: 15, height: 46, textAlignVertical: 'center' }}
        placeholder={placeholder}
        secureTextEntry={!show}
        autoCapitalize="none"
        value={value}
        onChangeText={onChangeText}
      />
      <Pressable
        onPress={() => setShow(s => !s)}
        accessibilityLabel={show ? 'Hide password' : 'Show password'}
        style={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}
      >
        <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={icon.m} color={color.textMuted} />
      </Pressable>
    </View>
  );
}

export default function LoginScreen({ navigation }: any) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  // Forgot password (FR07): email -> 6-digit code -> new password
  const [resetOpen, setResetOpen]   = useState(false);
  const [resetStep, setResetStep]   = useState<'email' | 'code'>('email');
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode]   = useState('');
  const [resetPw, setResetPw]       = useState('');
  const [resetBusy, setResetBusy]   = useState(false);

  const openReset = () => {
    setResetEmail(identifier.includes('@') ? identifier.trim() : '');
    setResetStep('email');
    setResetCode('');
    setResetPw('');
    setResetOpen(true);
  };

  const sendCode = async () => {
    if (!resetEmail.includes('@')) {
      Alert.alert('Enter your email', 'Use the email address you registered with.');
      return;
    }
    setResetBusy(true);
    try {
      await apiClient.post('/auth/forgot-password', { email: resetEmail.trim() });
      setResetStep('code');
    } catch (error: any) {
      const d = error.response?.data?.detail;
      Alert.alert('Couldn’t send the code', typeof d === 'string' ? d : 'Check the email address and try again.');
    } finally { setResetBusy(false); }
  };

  const resetPassword = async () => {
    if (resetCode.trim().length !== 6 || resetPw.length < 8) {
      Alert.alert('Check the form', 'Enter the 6-digit code and a new password of at least 8 characters.');
      return;
    }
    setResetBusy(true);
    try {
      await apiClient.post('/auth/reset-password', { email: resetEmail.trim(), code: resetCode.trim(), new_password: resetPw });
      setResetOpen(false);
      setIdentifier(resetEmail.trim());
      setPassword('');
      Alert.alert('Password reset', 'Sign in with your new password.');
    } catch (error: any) {
      const d = error.response?.data?.detail;
      Alert.alert('Couldn’t reset password', typeof d === 'string' ? d : 'Try again.');
    } finally { setResetBusy(false); }
  };

  const handleLogin = async () => {
    if (!identifier || !password) {
      Alert.alert('Fill in both fields', 'Enter your username or email and your password.');
      return;
    }

    setLoading(true);
    try {
      const response = await apiClient.post('/auth/login', {
        identifier,
        password,
      });

      const token = response.data.access_token;
      await AsyncStorage.setItem('token', token);
      await AsyncStorage.setItem('user', JSON.stringify(response.data.user));
      navigation.reset({ index: 0, routes: [{ name: 'Main' }] });  // no Login/Register left underneath
    } catch (error: any) {
      const msg = error.response?.data?.detail || 'Check your connection and try again.';
      Alert.alert('Couldn’t sign in', msg);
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
            <Text style={{ fontSize: 32, lineHeight: 38, fontWeight: '500' }}>Sign in</Text>
            <Text style={{ fontSize: 17, lineHeight: 24, color: color.textSecondary, marginTop: space.s, marginBottom: space.xxxl }}>
              Cook from what’s in your pantry, alongside the cooks you follow
            </Text>

            <Field label="Username or email">
              <TextInput
                style={inputStyle}
                placeholder="you@example.com"
                autoCapitalize="none"
                autoCorrect={false}
                value={identifier}
                onChangeText={setIdentifier}
              />
            </Field>

            <Field label="Password" style={{ marginBottom: space.s }}>
              <PasswordInput value={password} onChangeText={setPassword} placeholder="Your password" />
            </Field>
            <Pressable onPress={openReset} hitSlop={8} style={{ alignSelf: 'flex-end', marginBottom: space.xxl }}>
              <Text style={{ fontSize: 14, color: color.accent }}>Forgot password?</Text>
            </Pressable>

            <Button title="Sign in" loading={loading} onPress={handleLogin} />
          </View>

          <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: space.xs }}>
            <Text style={{ fontSize: 15, color: color.textSecondary }}>New to ReciLink?</Text>
            <Pressable onPress={() => navigation.navigate('Register')} hitSlop={8}>
              <Text style={{ fontSize: 15, fontWeight: '500', color: color.accent }}>Create an account</Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal visible={resetOpen} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setResetOpen(false)}>
        <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: color.bg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 56, paddingHorizontal: space.l, borderBottomWidth: 1, borderBottomColor: color.hairline }}>
            <Pressable onPress={() => setResetOpen(false)} hitSlop={8}>
              <Text style={{ fontSize: 15, color: color.textSecondary }}>Cancel</Text>
            </Pressable>
            <Text style={{ fontSize: 17, fontWeight: '600' }}>Reset password</Text>
            <View style={{ width: 48 }} />
          </View>
          <ScrollView contentContainerStyle={{ padding: space.xxl }} keyboardShouldPersistTaps="handled">
            {resetStep === 'email' ? (
              <>
                <Text style={{ fontSize: 15, lineHeight: 22, color: color.textSecondary, marginBottom: space.xl }}>
                  Enter the email you registered with. We’ll send a 6-digit code to reset your password.
                </Text>
                <Field label="Email" style={{ marginBottom: space.xxl }}>
                  <TextInput style={inputStyle} placeholder="you@example.com" autoCapitalize="none" keyboardType="email-address"
                    autoCorrect={false} value={resetEmail} onChangeText={setResetEmail} />
                </Field>
                <Button title="Send code" loading={resetBusy} onPress={sendCode} />
              </>
            ) : (
              <>
                <Text style={{ fontSize: 15, lineHeight: 22, color: color.textSecondary, marginBottom: space.xl }}>
                  If {resetEmail.trim()} is registered, a code is on its way. It expires in 15 minutes.
                </Text>
                <Field label="Code">
                  <TextInput style={inputStyle} placeholder="6 digits" keyboardType="number-pad" maxLength={6}
                    value={resetCode} onChangeText={setResetCode} />
                </Field>
                <Field label="New password" style={{ marginBottom: space.xxl }}>
                  <PasswordInput value={resetPw} onChangeText={setResetPw} placeholder="At least 8 characters" />
                </Field>
                <Button title="Reset password" loading={resetBusy} onPress={resetPassword} />
                <Pressable onPress={sendCode} hitSlop={8} style={{ alignSelf: 'center', marginTop: space.xl }}>
                  <Text style={{ fontSize: 14, color: color.accent }}>Send a new code</Text>
                </Pressable>
              </>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}
