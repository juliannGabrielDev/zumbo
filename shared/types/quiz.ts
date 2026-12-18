export interface AnswerOption {
	id: string;
	text: string;
}

export interface PublicQuestion {
	id: string;
	text: string;
	options: AnswerOption[];
	timeLimitSeconds: number;
	basePoints: number;
}

export interface Question extends PublicQuestion {
	correctOptionId: string;
}

export interface Quiz {
	id: string;
	title: string;
	questions: Question[];
}

export interface PlayerAnswer {
	playerId: string;
	questionId: string;
	optionId: string;
	answeredAt: number;
	responseTimeMs: number;
}

export type GamePhase =
	| 'GAME_COUNTDOWN'
	| 'QUESTION_PREVIEW'
	| 'QUESTION_ACTIVE'
	| 'QUESTION_RESULTS';

export type QuestionEndReason =
	| 'ALL_ANSWERED'
	| 'HOST_ENDED'
	| 'TIME_EXPIRED';

export type ComebackBadge =
	| 'NEW_LEADER'
	| 'COMEBACK_10'
	| 'COMEBACK_5'
	| 'COMEBACK_3';

export interface OptionDistribution {
	optionId: string;
	count: number;
}

export interface LeaderboardEntry {
	playerId: string;
	nickname: string;
	rank: number;
	previousRank: number | null;
	rankDelta: number;
	score: number;
	lastQuestionPoints: number;
	streak: number;
}

export interface QuestionResult {
	questionId: string;
	correctOptionId: string;
	reason: QuestionEndReason;
	totalEligible: number;
	correctCount: number;
	incorrectCount: number;
	unansweredCount: number;
	distribution: OptionDistribution[];
	leaderboard: LeaderboardEntry[];
}

export interface PlayerQuestionResult {
	questionId: string;
	correctOptionId: string;
	selectedOptionId: string | null;
	isCorrect: boolean;
	answerPoints: number;
	streakBonus: number;
	totalQuestionPoints: number;
	totalScore: number;
	streak: number;
	bestStreak: number;
	rank: number;
	previousRank: number | null;
	rankDelta: number;
	totalPlayers: number;
	pointsToNextRank: number | null;
	nextRankLabel: number | null;
	aheadNickname?: string | null;
	comebackBadge: ComebackBadge | null;
}

export interface GameState {
	quizId: string;
	quizTitle: string;
	phase: GamePhase;
	questionIndex: number;
	totalQuestions: number;
	question: PublicQuestion;
	questionStartedAt: number;
	answeredCount: number;
	eligibleCount: number;
}

export interface ServerGameState {
	gameInstanceId: string;
	quizId: string;
	quizTitle: string;
	phase: GamePhase;
	questionIndex: number;
	totalQuestions: number;
	activeQuestion: Question;
	phaseStartedAt: number;
	phaseEndsAt: number | null;
	questionStartedAt: number;
	eligiblePlayerIds?: string[];
	answers: Record<string, PlayerAnswer>;
	results: QuestionResult[];
	lastPlayerResults: Record<string, PlayerQuestionResult>;
}
