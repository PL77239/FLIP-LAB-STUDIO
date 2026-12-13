import { supabase, isSupabaseConfigured } from '../lib/supabase';

const DEMO_TODAY = {
  id: 'demo-today',
  day_number: 1,
  title: 'Velvet Rhodes 1974 (Demo)',
  original_artist: 'Upload your first sample in Admin',
  bpm: 92,
  musical_key: 'F# minor',
  audio_url: null,
  submissions_close_at: new Date(Date.now() + 18 * 3600 * 1000).toISOString(),
};

export async function fetchActiveCycle(userId = null) {
  if (!isSupabaseConfigured) {
    return {
      todaySample: DEMO_TODAY,
      votingSample: null,
      archive: [],
      myDownloadTs: null,
      mySubmission: null,
      myVotesCount: 0,
      isDemo: true,
    };
  }

  const now = new Date().toISOString();

  const [{ data: todaySample }, { data: votingSample }, { data: archive }] = await Promise.all([
    supabase
      .from('samples')
      .select('*')
      .lte('publish_at', now)
      .gt('submissions_close_at', now)
      .order('publish_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('samples')
      .select('*')
      .lte('submissions_close_at', now)
      .gt('voting_close_at', now)
      .order('publish_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('samples')
      .select('id, day_number, title, original_artist, bpm, musical_key, voting_close_at')
      .lte('voting_close_at', now)
      .order('day_number', { ascending: false })
      .limit(14),
  ]);

  let myDownloadTs = null;
  let mySubmission = null;
  let myVotesCount = 0;

  if (userId && todaySample) {
    const [{ data: dl }, { data: sub }] = await Promise.all([
      supabase
        .from('sample_downloads')
        .select('downloaded_at')
        .eq('user_id', userId)
        .eq('sample_id', todaySample.id)
        .maybeSingle(),
      supabase
        .from('submissions')
        .select('*')
        .eq('user_id', userId)
        .eq('sample_id', todaySample.id)
        .maybeSingle(),
    ]);
    myDownloadTs = dl?.downloaded_at || null;
    mySubmission = sub || null;
  }

  const battleTarget = votingSample || todaySample;
  if (userId && battleTarget) {
    const { count } = await supabase
      .from('votes')
      .select('*', { count: 'exact', head: true })
      .eq('sample_id', battleTarget.id)
      .eq('voter_id', userId);
    myVotesCount = count || 0;
  }

  return {
    todaySample: todaySample || DEMO_TODAY,
    votingSample: votingSample || todaySample || null,
    archive: archive || [],
    myDownloadTs,
    mySubmission,
    myVotesCount,
    isDemo: !todaySample,
  };
}

export async function recordDownloadAndFetch(sample) {
  let ts = new Date().toISOString();
  if (isSupabaseConfigured && sample.id !== 'demo-today') {
    const { data, error } = await supabase.rpc('record_sample_download', {
      p_sample_id: sample.id,
    });
    if (error) throw error;
    ts = data;
  }
  if (sample.audio_url) {
    const a = document.createElement('a');
    a.href = sample.audio_url;
    a.download = `${sample.title.replace(/[^a-z0-9]/gi, '_')}.wav`;
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  return ts;
}

export async function uploadFlipSubmission(sampleId, userId, file, durationSec) {
  const ext = file.name.split('.').pop().toLowerCase();
  const path = `${userId}/${sampleId}_${Date.now()}.${ext}`;

  const { error: uploadErr } = await supabase.storage
    .from('flips')
    .upload(path, file, { cacheControl: '3600', upsert: false });
  if (uploadErr) throw uploadErr;

  const { data: pub } = supabase.storage.from('flips').getPublicUrl(path);

  const { data, error: rpcErr } = await supabase.rpc('submit_flip', {
    p_sample_id: sampleId,
    p_audio_url: pub.publicUrl,
    p_duration_sec: durationSec,
  });
  if (rpcErr) throw rpcErr;
  return data;
}

export async function fetchABPair(sampleId) {
  if (!isSupabaseConfigured || !sampleId || sampleId === 'demo-today') return [];
  const { data, error } = await supabase.rpc('get_ab_pair', { p_sample_id: sampleId });
  if (error) throw error;
  return data || [];
}

export async function castABVote(sampleId, winnerId, loserId) {
  const { data, error } = await supabase.rpc('cast_ab_vote', {
    p_sample_id: sampleId,
    p_winner_id: winnerId,
    p_loser_id: loserId,
  });
  if (error) throw error;
  return data;
}

export async function fetchLeaderboard(sampleId) {
  const { data, error } = await supabase.rpc('get_leaderboard', { p_sample_id: sampleId });
  if (error) throw error;
  return data || [];
}

export async function fetchGlobalRanking(period = '30d') {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await supabase.rpc('get_global_ranking', { p_period: period });
  if (error) throw error;
  return data || [];
}

export async function adminFetchQueue() {
  const { data, error } = await supabase
    .from('samples')
    .select('*')
    .order('publish_at', { ascending: false })
    .limit(14);
  if (error) throw error;
  return data || [];
}

export async function adminCreateSample({ title, originalArtist, bpm, musicalKey, publishAt, file }) {
  const ext = file.name.split('.').pop().toLowerCase();
  const safeName = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const path = `${Date.now()}_${safeName}.${ext}`;

  const { error: uploadErr } = await supabase.storage
    .from('samples')
    .upload(path, file, { cacheControl: '3600', upsert: false });
  if (uploadErr) throw uploadErr;

  const { data: pub } = supabase.storage.from('samples').getPublicUrl(path);

  const pubDate = new Date(publishAt);
  const subClose = new Date(pubDate.getTime() + 24 * 3600 * 1000);
  const voteClose = new Date(pubDate.getTime() + 48 * 3600 * 1000);

  const { data, error } = await supabase
    .from('samples')
    .insert({
      title: title.trim(),
      original_artist: originalArtist.trim() || null,
      bpm: bpm ? Number(bpm) : null,
      musical_key: musicalKey.trim() || null,
      audio_url: pub.publicUrl,
      publish_at: pubDate.toISOString(),
      submissions_close_at: subClose.toISOString(),
      voting_close_at: voteClose.toISOString(),
    })
    .select()
    .single();

  if (error) throw error;
  return data;
}
