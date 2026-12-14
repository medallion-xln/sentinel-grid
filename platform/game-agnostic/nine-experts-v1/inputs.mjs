import { features } from '../portable-experts-v1/bundle/sentinel.mjs';

export const clamp = x => Math.max(-1, Math.min(1,x));

// One row per action. IDs only join public features to Prime's sampled returns.
export function encode(request, rewards) {
  const raw = features(request);
  const gains = request.legalActions.map(a => rewards.get(a.actionId));
  if (!gains.every(Number.isFinite)) throw Error('Missing sampled return');
  return raw.map((row,i) => {
    const kind = row?.[0] ?? 0;
    const fields = (row ?? Array(14).fill(0)).slice(1).map((x,j) =>
      clamp([4,9,10].includes(j) ? x : x/1e6));
    const scout = Float32Array.from([...[0,1,2,3,4].map(k=>Number(kind===k)), ...fields]);
    const other = Math.max(0,...gains.filter((_,j)=>j!==i));
    const strategy = Float32Array.from([...scout, request.sequence/2, clamp(gains[i]),
      clamp(other), clamp(gains[i]-other), Number(gains[i]>0)]);
    return {scout,strategy};
  });
}
