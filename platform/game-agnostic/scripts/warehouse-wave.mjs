export function largerWave(base) {
  const obs = structuredClone(base);
  obs.jobs = Array.from({ length: 32 }, (_, i) => ({
    ...obs.jobs[i % 6],
    id: 'J' + i,
    deadline: 40 + i * 3,
  }));
  for (const r of obs.robots) {
    r.range = 120;
    r.shiftEnd = 130;
  }
  return obs;
}
