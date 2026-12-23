# FLIP LAB STUDIO (`flip-lab.studio`)

Daily sample-flip beat battle platform (Vite + WebGL GLSL + Web Audio API + Supabase).

## Core Features
- Discord & Google OAuth (Supabase Auth) + Producer Profiles (`@handle`, country code)
- Hidden Admin Queue (`/admin` nav tab for `is_admin = true`) to upload samples directly to Supabase Storage
- Server-verified `<60m Speedrun` download-to-upload tracking
- Client-side audio duration validation (15–95s, max 10 MB)
- Blind A/B Listening Room with atomic Elo rating updates & 3-vote leaderboard gating
- Daily-seeded 3D slime backdrop keyed to the current sample day

## Database
Apply `supabase/schema_v2.sql`, then `supabase/schema_v3.sql`, in the Supabase SQL editor. v3 adds the missing A/B pair and standings RPCs, vote uniqueness, and blind submission reads.
