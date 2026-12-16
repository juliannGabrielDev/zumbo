import type { Quiz } from '../../shared/types/quiz';

export interface QuizRepository {
  getDefaultQuiz(): Promise<Quiz>;
  getQuizById(id: string): Promise<Quiz | null>;
}

const DEFAULT_QUIZ: Quiz = {
  id: 'default-general-es',
  title: 'Cultura general',
  questions: [
    {
      id: 'q-1',
      text: '¿Cuál es el océano más grande de la Tierra?',
      options: [
        { id: 'a', text: 'Océano Atlántico' },
        { id: 'b', text: 'Océano Pacífico' },
        { id: 'c', text: 'Océano Índico' },
        { id: 'd', text: 'Océano Ártico' },
      ],
      correctOptionId: 'b',
      timeLimitSeconds: 20,
      basePoints: 1000,
    },
    {
      id: 'q-2',
      text: '¿Qué planeta del sistema solar es conocido como el planeta rojo?',
      options: [
        { id: 'a', text: 'Venus' },
        { id: 'b', text: 'Júpiter' },
        { id: 'c', text: 'Marte' },
        { id: 'd', text: 'Saturno' },
      ],
      correctOptionId: 'c',
      timeLimitSeconds: 20,
      basePoints: 1000,
    },
    {
      id: 'q-3',
      text: '¿Quién pintó «La noche estrellada»?',
      options: [
        { id: 'a', text: 'Pablo Picasso' },
        { id: 'b', text: 'Claude Monet' },
        { id: 'c', text: 'Salvador Dalí' },
        { id: 'd', text: 'Vincent van Gogh' },
      ],
      correctOptionId: 'd',
      timeLimitSeconds: 20,
      basePoints: 1000,
    },
    {
      id: 'q-4',
      text: '¿Cuál es el símbolo químico del oro en la tabla periódica?',
      options: [
        { id: 'a', text: 'Au' },
        { id: 'b', text: 'Ag' },
        { id: 'c', text: 'Fe' },
        { id: 'd', text: 'Go' },
      ],
      correctOptionId: 'a',
      timeLimitSeconds: 20,
      basePoints: 1000,
    },
    {
      id: 'q-5',
      text: '¿En qué continente se encuentra la cordillera de los Andes?',
      options: [
        { id: 'a', text: 'Europa' },
        { id: 'b', text: 'Asia' },
        { id: 'c', text: 'América del Sur' },
        { id: 'd', text: 'África' },
      ],
      correctOptionId: 'c',
      timeLimitSeconds: 20,
      basePoints: 1000,
    },
  ],
};

/**
 * In-memory static quiz repository. Designed behind QuizRepository
 * so it can be replaced later by a Cloudflare D1-backed implementation.
 */
export class StaticQuizRepository implements QuizRepository {
  async getDefaultQuiz(): Promise<Quiz> {
    return structuredClone(DEFAULT_QUIZ);
  }

  async getQuizById(id: string): Promise<Quiz | null> {
    if (id === DEFAULT_QUIZ.id) {
      return structuredClone(DEFAULT_QUIZ);
    }
    return null;
  }
}
