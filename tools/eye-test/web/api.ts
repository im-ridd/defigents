import type {
  AnswerRequest,
  DeckView,
  FinishedView,
  OutcomeView,
  QuestionView,
  ResultsView,
} from '../src/app/contract.ts';

async function call<T>(path: string, body?: unknown): Promise<T> {
  const options =
    body === undefined
      ? {}
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  const response = await fetch(`/api/decks${path}`, options);
  const value = (await response.json()) as unknown;
  if (!response.ok) throw new Error((value as { error: { message: string } }).error.message);
  return value as T;
}

export const api = {
  decks: (): Promise<DeckView[]> => call(''),
  question: (deck: string): Promise<QuestionView | FinishedView> => call(`/${deck}/question`),
  wait: (deck: string, question: number, minutes: number): Promise<QuestionView | FinishedView> =>
    call(`/${deck}/wait`, { question, minutes }),
  answer: (deck: string, answer: AnswerRequest): Promise<OutcomeView> => call(`/${deck}/answer`, answer),
  results: (deck: string): Promise<ResultsView> => call(`/${deck}/results`),
};
