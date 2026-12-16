import type { Avatar } from './avatar';
export interface Player {
	id: string;
	nickname: string;
	avatar?: Avatar;
	score: number;
	connected: boolean;
	lastQuestionPoints: number;
	lastAnswerPoints: number;
	lastStreakBonus: number;
	streak: number;
	bestStreak: number;
	correctAnswers: number;
	incorrectAnswers: number;
	unansweredCount: number;
	totalCorrectTimeMs: number;
	rank: number | null;
	previousRank: number | null;
	rankDelta: number;
}

