import { supabase, isSupabaseConfigured } from '../lib/supabase';

let submissionCountRpcState = 'unknown';
let submissionCountRpcProbe = null;

async function readSubmissionCount(sampleId) {
  if (submissionCountRpcState !== 'missing') {
    if (!submissionCountRpcProbe) {
      submissionCountRpcProbe = supabase
        .rpc('get_submission_count', { p_sample_id: sampleId })
        .then(({ data, error }) => {
          if (!error && typeof data === 'number') {
            submissionCountRpcState = 'ready';
            return data;
          }
          submissionCountRpcState = 'missing';
          return null;
        })
        .finally(() => {
          submissionCountRpcProbe = null;
        });
    }
    const counted = await submissionCountRpcProbe;
    if (typeof counted === 'number') return counted;
  }

  const { count } = await supabase
    .from('submissions')
    .select('*', { count: 'exact', head: true })
    .eq('sample_id', sampleId);
  return count || 0;
}

const DEMO_TODAY = {
  id: 'demo-today',
  day_number: 1,
  title: 'Velvet Rhodes 1974 (Demo)',
  original_artist: 'Connect Supabase to load the live battle',
  bpm: 92,
  musical_key: 'F# minor',
  audio_url: null,
  submissions_close_at: new Date(Date.now() + 18 * 3600 * 1000).toISOString(),
  voting_close_at: new Date(Date.now() + 42 * 3600 * 1000).toISOString(),
};

function phaseForSample(sample, now = Date.now()) {
  if (!sample) return 'empty';
  if (sample.id === 'demo-today') return 'demo';
  const publish = new Date(sample.publish_at).getTime();
  const submitClose = new Date(sample.submissions_close_at).getTime();
  const voteClose = new Date(sample.voting_close_at).getTime();
  if (now < publish) return 'empty';
  if (now < submitClose) return 'submit';
  if (now < voteClose) return 'vote';
  return 'idle';
}

export async function fetchActiveCycle(userId = null) {
  if (!isSupabaseConfigured) {
    return {
      todaySample: DEMO_TODAY,
      votingSample: null,
      featuredSample: DEMO_TODAY,
      archive: [],
      myDownloadTs: null,
      mySubmission: null,
      myVotesCount: 0,
      submissionCount: 0,
      phase: 'demo',
      isDemo: true,
    };
  }

  const nowIso = new Date().toISOString();

  const [{ data: openSample }, { data: latestSample }, { data: archive }] = await Promise.all([
    supabase
      .from('samples')
      .select('*')
      .lte('publish_at', nowIso)
      .gt('voting_close_at', nowIso)
      .order('publish_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('samples')
      .select('*')
      .lte('publish_at', nowIso)
      .order('publish_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('samples')
      .select('id, day_number, title, original_artist, bpm, musical_key, audio_url, voting_close_at')
      .lte('voting_close_at', nowIso)
      .order('day_number', { ascending: false })
      .limit(14),
  ]);

  const featuredSample = openSample || latestSample || null;
  const phase = phaseForSample(featuredSample);
  const todaySample = phase === 'submit' ? featuredSample : null;
  const votingSample = phase === 'vote' ? featuredSample : null;

  let myDownloadTs = null;
  let mySubmission = null;
  let myVotesCount = 0;
  let submissionCount = 0;

  if (featuredSample) {
    submissionCount = await readSubmissionCount(featuredSample.id);
  }

  if (userId && featuredSample) {
    const [{ data: dl }, { data: sub }] = await Promise.all([
      supabase
        .from('sample_downloads')
        .select('downloaded_at')
        .eq('user_id', userId)
        .eq('sample_id', featuredSample.id)
        .maybeSingle(),
      supabase
        .from('submissions')
        .select('*')
        .eq('user_id', userId)
        .eq('sample_id', featuredSample.id)
        .maybeSingle(),
    ]);
    myDownloadTs = dl?.downloaded_at || null;
    mySubmission = sub || null;

    const { count } = await supabase
      .from('votes')
      .select('*', { count: 'exact', head: true })
      .eq('sample_id', featuredSample.id)
      .eq('voter_id', userId);
    myVotesCount = count || 0;
  }

  return {
    todaySample: todaySample || featuredSample,
    votingSample,
    featuredSample,
    archive: archive || [],
    myDownloadTs,
    mySubmission,
    myVotesCount,
    submissionCount,
    phase,
    isDemo: false,
  };
}

export async function recordDownloadAndFetch(sample, { record = true } = {}) {
  let ts = null;
  if (record && isSupabaseConfigured && sample.id !== 'demo-today') {
    const { data, error } = await supabase.rpc('record_sample_download', {
      p_sample_id: sample.id,
    });
    if (error) throw error;
    ts = data;
  }
  if (sample.audio_url) {
    const ext = sample.audio_url.split('.').pop()?.split('?')[0] || 'wav';
    const filename = `${sample.title.replace(/[^a-z0-9]/gi, '_')}.${ext}`;
    try {
      const res = await fetch(sample.audio_url);
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
    } catch {
      window.open(sample.audio_url, '_blank', 'noopener');
    }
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
