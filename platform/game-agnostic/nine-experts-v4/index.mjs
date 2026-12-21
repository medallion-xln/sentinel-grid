import { review } from './review.mjs';

export function recommend(options, history = [], omit = []) {
  return review(options, history, omit);
}
