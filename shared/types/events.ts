import type { Avatar } from './avatar';
import type {
	PlayerQuestionResult,
	PublicQuestion,
	QuestionResult,
} from './quiz';
import type { RoomState } from './room';

export type RoomClosedReason =
	| 'HOST_CLOSED'
	| 'HOST_TIMEOUT'
	| 'FINISHED_TIMEOUT';

export type GameErrorCode =
	| 'GAME_ALREADY_STARTED'
	| 'GAME_NOT_STARTED'
	| 'NO_PLAYERS'
	| 'QUESTION_NOT_ACTIVE'
	| 'QUESTION_EXPIRED'
	| 'INVALID_QUESTION'
	| 'INVALID_OPTION'
	| 'ALREADY_ANSWERED'
	| 'UNAUTHORIZED_ACTION'
	| 'INVALID_GAME_PHASE';

export type ClientEvent =
	| { type: 'UPDATE_AVATAR'; avatar: Avatar }
	| {
		type: 'JOIN_ROOM';
		nickname: string;
	}
	| {
		type: 'RESUME_SESSION';
		playerId: string;
		sessionToken: string;
	}
	| {
		type: 'LEAVE_ROOM';
	}
	| {
		type: 'AUTH_HOST';
		token: string;
	}
	| {
		type: 'START_GAME';
	}
	| {
		type: 'SUBMIT_ANSWER';
		questionId: string;
		optionId: string;
	}
	| {
		type: 'END_QUESTION';
	}
	| {
		type: 'NEXT_QUESTION';
	}
	| {
		type: 'KICK_PLAYER';
		playerId: string;
	}
	| {
		type: 'CLOSE_ROOM';
	}
	| {
		type: 'TIME_SYNC';
		clientTime: number;
	};

export type ServerEvent =
	| {
		type: 'ROOM_STATE';
		room: RoomState;
	}
	| {
		type: 'HOST_AUTHENTICATED';
	}
	| {
		type: 'PLAYER_JOINED';
		playerId: string;
		sessionToken: string;
	}
	| {
		type: 'SESSION_RESTORED';
		playerId: string;
	}
	| {
		type: 'SESSION_EXPIRED';
	}
	| {
		type: 'GAME_STARTED';
		quizId: string;
		quizTitle: string;
		totalQuestions: number;
		serverTime: number;
	}
	| {
		type: 'GAME_COUNTDOWN_STARTED';
		serverTime: number;
		phaseStartedAt: number;
		phaseEndsAt: number;
	}
	| {
		type: 'QUESTION_PREVIEW_STARTED';
		questionIndex: number;
		totalQuestions: number;
		questionId: string;
		questionText: string;
		serverTime: number;
		phaseStartedAt: number;
		phaseEndsAt: number;
	}
	| {
		type: 'QUESTION_STARTED';
		questionIndex: number;
		totalQuestions: number;
		question: PublicQuestion;
		questionStartedAt: number;
		serverTime: number;
		phaseStartedAt: number;
		phaseEndsAt: number;
		eligibleCount: number;
	}
	| {
		type: 'ANSWER_ACCEPTED';
		questionId: string;
		optionId: string;
		responseTimeMs: number;
		serverTime: number;
	}
	| {
		type: 'ANSWER_REJECTED';
		code: GameErrorCode;
		message: string;
	}
	| {
		type: 'ANSWER_PROGRESS';
		questionId: string;
		answeredCount: number;
		eligibleCount: number;
	}
	| {
		type: 'QUESTION_ENDED';
		result: QuestionResult;
		playerResult?: PlayerQuestionResult;
		serverTime: number;
	}
	| {
		type: 'GAME_FINISHED';
		totalQuestions: number;
		completedQuestions: number;
		expiresAt: number;
		serverTime: number;
	}
	| {
		type: 'TIME_SYNC';
		clientTime: number;
		serverTime: number;
	}
	| {
		type: 'ROOM_CLOSED';
		reason: RoomClosedReason;
	}
	| {
		type: 'KICKED';
	}
	| {
		type: 'ERROR';
		message: string;
		code?: GameErrorCode;
	};

