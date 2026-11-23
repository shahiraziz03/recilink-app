import apiClient from './apiClient';

/**
 * Upload a photo picked on the phone to Cloudinary through the backend
 * (POST /uploads, the same endpoint the web app uses) and return its public URL.
 * Already-hosted URLs are returned unchanged, so editing a recipe without
 * changing its photo doesn't upload again.
 */
export async function uploadImage(uri: string): Promise<string> {
  if (/^https?:\/\//.test(uri)) return uri;
  const name = uri.split('/').pop() || 'photo.jpg';
  const ext = (name.split('.').pop() || 'jpg').toLowerCase();
  const type = ext === 'png' ? 'image/png' : ext === 'heic' ? 'image/heic' : 'image/jpeg';

  const form = new FormData();
  // React Native's FormData takes a { uri, name, type } file descriptor
  form.append('file', { uri, name, type } as any);

  const res = await apiClient.post('/uploads', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 60000,
  });
  return res.data.url as string;
}
