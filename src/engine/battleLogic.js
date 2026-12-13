import { supabase, isSupabaseConfigured } from '../lib/supabase';

const DEMO_TODAY = {
  id: 'demo-today',
  day_number: 42,
  title: 'Velvet Rhodes 1974',
  original_artist: 'Tokyo Jazz-Fusion Tape',
  bpm: 92,
  musical_key: 'F# minor',
  audio_url: null,
};

const DEMO_ARCHIVE = [
  { day_number: 41, title: 'Dusty Detroit Soul', bpm: 88, musical_key: 'C minor', winner: 'kuro_beats (PL)' },
  { day_number: 40, title: '70s Italian Library', bpm: 96, musical_key: 'D minor', winner: 'vortex.wav (DE)' },
  { day_number: 39, title: 'French New Wave Keys', bpm: 124, musical_key: 'A minor', winner: 'milo_ukg (UK)' },
  { day_number: 38, title: 'Midnight Synth-Funk', bpm: 108, musical_key: 'G minor', winner: 'solaris_99 (NL)' },
];

export async function fetchActiveCycle() {
  if (!isSupabaseConfigured) {
    return { todaySample: DEMO_TODAY, votingSample: DEMO_TODAY, archive: DEMO_ARCHIVE, isDemo: true };
  }

  try {
    const now = new Date().toISOString();
    const { data: todaySample } = await supabase
      .from('samples')
      .select('*')
      .lte('publish_at', now)
      .gt('submissions_close_at', now)
      .order('publish_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: votingSample } = await supabase
      .from('samples')
      .select('*')
      .lte('submissions_close_at', now)
      .gt('voting_close_at', now)
      .order('publish_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: archive } = await supabase
      .from('samples')
      .select('day_number, title, bpm, musical_key')
      .lte('voting_close_at', now)
      .order('day_number', { ascending: false })
      .limit(7);

    return {
      todaySample: todaySample || DEMO_TODAY,
      votingSample: votingSample || todaySample || DEMO_TODAY,
      archive: archive?.length ? archive : DEMO_ARCHIVE,
      isDemo: !todaySample,
    };
  } catch {
    return { todaySample: DEMO_TODAY, votingSample: DEMO_TODAY, archive: DEMO_ARCHIVE, isDemo: true };
  }
}

export async function recordDownload(sampleId) {
  if (!isSupabaseConfigured || sampleId === 'demo-today') return new Date().toISOString();
  const { data, error } = await supabase.rpc('record_sample_download', { p_sample_id: sampleId });
  if (error) console.warn('Download log skipped (not signed in):', error.message);
  return data || new Date().toISOString();
}

export async function castVote(sampleId, winnerId, loserId) {
  if (!isSupabaseConfigured || sampleId === 'demo-today') {
    return { delta: 16, winner_elo: 1216, loser_elo: 1184 };
  }
  const { data, error } = await supabase.rpc('cast_ab_vote', {
    p_sample_id: sampleId,
    p_winner_id: winnerId,
    p_loser_id: loserId,
  });
  if (error) throw error;
  return data;
}
