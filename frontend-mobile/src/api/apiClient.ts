import axios from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert } from 'react-native';
import { navigationRef } from '../navigation/navigationRef';

// Android Emulator: 10.0.2.2 maps to localhost on your machine
// iOS Physical Device: use EXPO_PUBLIC_API_URL in .env
const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:8000/api/v1';

const apiClient = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Automatically attach JWT token to every request if available
apiClient.interceptors.request.use(
  async (config) => {
    const token = await AsyncStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// A signed-in request refused with 401 means the stored token has expired
// (tokens last 24 hours) or is no longer valid. Without this the app kept
// sending the dead token and every save, comment and streak failed silently.
let signingOut = false;
apiClient.interceptors.response.use(
  response => response,
  async (error) => {
    const sentToken = !!error.config?.headers?.Authorization;
    const isAuthCall = String(error.config?.url ?? '').startsWith('/auth/');
    if (error.response?.status === 401 && sentToken && !isAuthCall && !signingOut) {
      signingOut = true;
      await AsyncStorage.multiRemove(['token', 'user']);
      if (navigationRef.isReady()) {
        navigationRef.reset({ index: 0, routes: [{ name: 'Login' }] });
      }
      Alert.alert('Signed out', 'Your session has expired. Sign in again to continue.');
      setTimeout(() => { signingOut = false; }, 2000);
    }
    return Promise.reject(error);
  },
);

export default apiClient;
