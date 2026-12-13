import { supabase, isSupabaseConfigured } from '../lib/supabase';

export async function signInWithProvider(provider) {
  if (!isSupabaseConfigured) throw new Error('Supabase not configured');
  const { error } = await supabase.auth.signInWithOAuth({
    provider, // 'discord' | 'google'
    options: {
      redirectTo: window.location.origin,
    },
  });
  if (error) throw error;
}

export async function signOut() {
  if (!isSupabaseConfigured) return;
  await supabase.auth.signOut();
}

export async function getCurrentProfile() {
  if (!isSupabaseConfigured) return { user: null, profile: null };
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) return { user: null, profile: null };

  const { data: profile } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', session.user.id)
    .maybeSingle();

  return { user: session.user, profile };
}

export async function updateProfile(userId, handle, countryCode) {
  const cleanHandle = handle.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
  if (cleanHandle.length < 3) throw new Error('Handle must be at least 3 characters');

  const { data, error } = await supabase
    .from('profiles')
    .update({ handle: cleanHandle, country_code: countryCode.toUpperCase() })
    .eq('id', userId)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export function onAuthChange(callback) {
  if (!isSupabaseConfigured) return;
  supabase.auth.onAuthStateChange(async () => {
    const state = await getCurrentProfile();
    callback(state);
  });
}
