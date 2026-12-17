export type SoundEffectId =
  | 'UI_CLICK'
  | 'UI_BACK'
  | 'UI_ERROR'
  | 'PLAYER_JOIN'
  | 'PLAYER_LEAVE'
  | 'AVATAR_CHANGE'
  | 'AVATAR_SAVE'
  | 'ANSWER_SELECT'
  | 'ANSWER_CORRECT'
  | 'ANSWER_WRONG'
  | 'TIMER_TICK'
  | 'TIME_UP'
  | 'STREAK'
  | 'QUESTION_TRANSITION'
  | 'SCORE_COUNT'
  | 'RANK_UP'
  | 'RANK_DOWN'
  | 'NEW_LEADER'
  | 'PODIUM_THIRD'
  | 'PODIUM_SECOND'
  | 'PODIUM_SUSPENSE'
  | 'PODIUM_FIRST'
  | 'CONFETTI';

export type SoundCategory =
  | 'interface'
  | 'lobby'
  | 'game'
  | 'leaderboard'
  | 'podium';

export type AudioPriority = 'high' | 'medium' | 'low';

export type AudioScope = 'ui' | 'lobby' | 'game' | 'timer' | 'leaderboard' | 'podium';

export type MusicTrackId =
  | 'lobby'
  | 'question-01'
  | 'question-02'
  | 'question-03'
  | 'leaderboard'
  | 'victory';

export type ProceduralCompositionId =
  | 'GAME_COUNTDOWN'
  | 'PREVIEW_A'
  | 'PREVIEW_B'
  | 'PREVIEW_C';

export type ProceduralInstrument =
  | 'lead'
  | 'marimba'
  | 'pluck'
  | 'bass'
  | 'pad'
  | 'kick'
  | 'snare'
  | 'hihat'
  | 'rim'
  | 'sweep';

export interface AdsrEnvelope {
  attackSec: number;
  decaySec: number;
  sustainLevel: number;
  releaseSec: number;
}

export interface ProceduralEvent {
  offsetSec: number;
  durationSec: number;
  instrument: ProceduralInstrument;
  notes?: readonly string[];
  endFreq?: number;
  startFreq?: number;
  gain?: number;
  filterFreq?: number;
  label?: string;
}

export interface ProceduralCompositionSpec {
  id: ProceduralCompositionId;
  label: string;
  bpm: number;
  key: string;
  durationSec: number;
  motif: readonly string[];
  description: string;
  events: readonly ProceduralEvent[];
}

export interface ProceduralPlayOptions {
  startOffsetSec?: number;
  loop?: boolean;
  volume?: number;
  onBeat?: (beatIndex: number) => void;
  onEnded?: () => void;
}

export interface AudioSettings {
  masterVolume: number;
  musicVolume: number;
  effectsVolume: number;
  muted: boolean;
  musicEnabled: boolean;
  effectsEnabled: boolean;
}

export interface PlaySoundOptions {
  priority?: AudioPriority;
  scope?: AudioScope;
  dedupeKey?: string;
  streak?: number;
  countdownStep?: number;
  gainScale?: number;
}

export interface SoundEffectMeta {
  id: SoundEffectId;
  label: string;
  category: SoundCategory;
  priority: AudioPriority;
  scope: AudioScope;
  durationMs: number;
  cooldownMs: number;
}

export interface MusicTrackMeta {
  id: MusicTrackId;
  label: string;
  src: string;
  loop: boolean;
  enabled: boolean;
  durationSec: number | null;
}

export interface MusicPlayOptions {
  fadeInMs?: number;
  loop?: boolean;
  volume?: number;
}

export type AudioEngineState = 'uninitialized' | 'suspended' | 'running' | 'closed' | 'unsupported';
