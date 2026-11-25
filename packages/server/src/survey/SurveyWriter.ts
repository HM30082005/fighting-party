/**
 * Stage 7: the AI side of the roast survey.
 *
 *   friend's name + fighter description + spice + 4 categories ──write-questions──▶ 4 fresh questions
 *   blank / "Make something up" answers ──invent-answer──▶ invented stories (one call per friend)
 *
 * Both go through AIService (Claude Code on the host by default). The room never waits on them for
 * long: if a call fails or is slow, the hand-written bank (questionBank.ts) fills in.
 */
import type { AIService } from '../ai/AIService.ts';
import { inventAnswersTask, writeQuestionsTask, type InventAnswersInput, type WriteQuestionsInput } from '../ai/tasks.ts';
import type { SurveyQuestion } from './questionBank.ts';

export interface SurveyAI {
  writeQuestions(input: WriteQuestionsInput): Promise<SurveyQuestion[]>;
  /** index → invented answer. */
  inventAnswers(input: InventAnswersInput): Promise<Map<number, string>>;
}

export function createSurveyAI(ai: AIService, log: (m: string) => void = () => {}): SurveyAI {
  return {
    async writeQuestions(input) {
      const t0 = Date.now();
      const res = await ai.run(writeQuestionsTask(input));
      log(`Survey questions about ${input.name} written by ${res.source} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
      return res.value.questions;
    },
    async inventAnswers(input) {
      const res = await ai.run(inventAnswersTask(input));
      return new Map(res.value.answers.map((a) => [a.index, a.answer]));
    },
  };
}
