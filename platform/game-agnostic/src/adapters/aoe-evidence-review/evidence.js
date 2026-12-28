/**
 * Self-Contained AOE Evidence Verification & Nexus/Oracle Expert Assessment
 * Ported from Medallion XLN AOE Adapter v2.3.0 (Sentinel Grid Kernel v0.9.0).
 *
 * Pure deterministic, zero-external-dependency R0 evidence verification:
 *   - Nexus expert: checks unresolved source/requirement dependencies.
 *   - Oracle expert: tracks longitudinal official-source coverage & availability drops.
 *   - Verifier: checks quote grounding, clause-level modifier binding, numeric limits,
 *     negations, and contradiction consistency.
 */
import { evaluateOracle } from '../../experts/oracle.js';
import { evaluateNexus } from '../../experts/nexus.js';
import { sha256 } from '../../core/determinism.js';

export function assessExperts(subject, dependencies, observationHistory = [], graph = null) {
  const entities = [{ id: 'decision', critical: true }];
  const relationships = [];
  for (const [id, present] of Object.entries(dependencies)) {
    relationships.push({ from: 'decision', to: id, kind: 'depends' });
    if (present) entities.push({ id });
  }
  const context = { subjectDigest: sha256(subject) };
  const nexus = evaluateNexus({ canonicalState: graph ?? { entities, relationships }, context });
  const oracle = evaluateOracle({ observationHistory, context });
  return {
    nexus: {
      digest: nexus.outputDigest,
      unresolved: nexus.signals.unresolvedDependencyCount,
      dependencies: graph?.relationships.length ?? relationships.length,
      missing: Object.keys(dependencies).filter((key) => !dependencies[key]),
    },
    oracle: {
      digest: oracle.outputDigest,
      frames: oracle.signals.historyFrameCount,
      sufficient: Boolean(oracle.signals.sufficientHistory),
      declining: oracle.signals['channel:coverage:direction'] < 0,
      availabilityDrop:
        oracle.signals['channel:availability:direction'] < 0 &&
        oracle.signals['channel:availability:level'] === 0 &&
        oracle.signals.partialChannelCount === 0,
    },
  };
}

function terms(text) {
  return (String(text ?? '').toLowerCase().match(/[\p{L}\d]+/gu) ?? [])
    .filter(
      (word) =>
        !/^(a|an|the|find|i|need|with|of|in|to|for|or|and|allowing|offering|teaching|that|offers|under|per|day|located)$/.test(
          word,
        ),
    )
    .map((word) => word.replace(/s$/, ''));
}

function proofTerms(text) {
  return terms(
    String(text ?? '')
      .replace(/\bservices$/i, '')
      .replace(/\b(?:no stairs|step[- ]free)\b/gi, 'stepfree')
      .replace(/\bwheelchair access(?:ible)?\b/gi, 'wheelchairaccessible')
      .replace(/\b(?:saturday and sunday|sunday and saturday)\b/gi, 'weekend'),
  ).filter((word) => !/^(?:show|me|looking|want|cost|at|least|most|less|than|within)$/.test(word));
}

export function compareLimit(goal, text) {
  const limit = String(goal ?? '').match(
    /\b(under|less than|at most|at least|within)\s*([$€£]?)\s*(\d+(?:\.\d+)?)\s*(hours?|minutes?|yen|people|years?)?\b/i,
  );
  if (!limit) return null;
  const [, operator, currency, amount, unit] = limit;
  const values = [
    ...String(text ?? '').matchAll(/([$€£]?)\s*(\d+(?:\.\d+)?)\s*(hours?|minutes?|yen|people|years?)?\b/gi),
  ].filter((match) => match[1] === currency && match[3]?.toLowerCase() === unit?.toLowerCase());
  if (values.length !== 1) return 'unknown';
  const value = Number(values[0][2]);
  const bound = Number(amount);
  if (!currency && !unit && !/\b(aged?|older|younger|minimum age)\b/i.test(text)) return 'unknown';
  const op = operator.toLowerCase();
  const matches =
    op === 'at least'
      ? value >= bound
      : ['within', 'at most'].includes(op)
        ? value <= bound
        : value < bound;
  return matches ? 'supported' : 'contradicted';
}

export function conditionCovered(label, quote) {
  if (
    !label ||
    !quote ||
    /\b(?:no(?! stairs\b)|not(?!(?: yet)? (?:expired|closed|suspended|withdrawn|unavailable|ineligible)\b)|never|without|unconfirmed|pending|undecided|unverified|on request|may be|might be)\b/i.test(
      quote,
    )
  ) {
    return false;
  }
  const clauses = quote.split(/[;!?]|\.(?:\s|$)|\b(?:but|whereas|while)\b/i);
  for (const match of label.matchAll(
    /\b(accessible|licensed|accredited|insured|certified|bilingual|independent|nonprofit|free)\s+([\p{L}-]+)/giu,
  )) {
    const [modifier, noun] = proofTerms(match[0]);
    if (
      noun &&
      !clauses.some((clause) => {
        const words = proofTerms(clause);
        return words.includes(modifier) && words.includes(noun);
      })
    ) {
      return false;
    }
  }
  const limit = compareLimit(label, quote);
  if (limit && limit !== 'supported') return false;
  const quoted = new Set(proofTerms(quote));
  const resolved = label.replace(/\b[\p{L}\d]+(?:\s+or\s+[\p{L}\d]+)+\b/giu, (group) =>
    group.split(/\s+or\s+/i).find((choice) => proofTerms(choice).some((word) => quoted.has(word))) ?? group,
  );
  const required = proofTerms(
    limit === 'supported'
      ? resolved.replace(/\b(under|less than|at most|at least|within)\s*[$€£]?\s*\d+(?:\.\d+)?\b/i, '')
      : resolved,
  );
  return (required.length > 0 || limit === 'supported') && required.every((word) => quoted.has(word));
}

function checkMatchesPassages(item, check) {
  if (typeof check.ref !== 'string' || !check.ref.trim() || item.url !== check.url || item.date !== check.date) {
    return false;
  }
  const refs = check.ref.split(/\s*,\s*/);
  const byRef = new Map(item.passages.map((p) => [p.ref, p.text]));
  return (
    new Set(refs).size === refs.length &&
    refs.every((ref) => ref && byRef.has(ref)) &&
    refs.map((ref) => byRef.get(ref)).join(' ') === check.quote
  );
}

export function evidenceExperts(goal, decision, { directEvidence = null, semanticReview = null } = {}) {
  const required = new Set(terms(goal.criterion ?? ''));
  const byDate = new Map();
  const availability = new Map();
  const sources = (goal.sources ?? []).filter((source) => source.source === 'official');
  for (const source of sources) {
    const tick = Date.parse(`${source.date}T00:00:00Z`) / 86400000;
    if (!Number.isInteger(tick) || new Date(tick * 86400000).toISOString().slice(0, 10) !== source.date) continue;
    const matches = byDate.get(tick) ?? new Set();
    for (const passage of source.passages) {
      const related = terms(passage.text).filter((word) => required.has(word));
      for (const word of related) matches.add(word);
      if (!related.length) continue;
      const status = passage.text.replace(
        /\bnot (?:yet )?(closed|expired|suspended|withdrawn|unavailable|ineligible)\b/gi,
        'active',
      );
      const adverse =
        /\b(?:closed|expired|withdrawn|suspended|unavailable|ineligible|fully booked|cancelled|no longer available|not accepting)\b/i;
      if (adverse.test(status)) availability.set(tick, 0);
      else if (/\b(?:active|open|available|eligible|accepting|reopened|renewed)\b/i.test(status) && !availability.has(tick)) {
        availability.set(tick, 1);
      }
    }
    byDate.set(tick, matches);
  }
  const history = [...byDate].map(([tick, matches]) => ({
    tick,
    channels: {
      coverage: matches.size / Math.max(required.size, 1),
      ...(availability.has(tick) && { availability: availability.get(tick) }),
    },
  }));
  const latest = sources.map((source) => source.date).sort().at(-1);
  const current = sources.filter((source) => source.date === latest);
  const dependencies = { officialSource: current.some((source) => source.url === decision?.url) };
  const direct = goal.apiEvidence && directEvidence ? directEvidence(goal) : null;
  const semantic =
    goal.apiEvidence && !direct && decision?.verdict === 'supported' && semanticReview
      ? semanticReview(goal, { audit: true })
      : null;

  if (semantic?.verdict === 'supported' && decision.url === semantic.url && decision.quote === semantic.quote) {
    dependencies.fullClaim = true;
  } else if (
    direct &&
    decision?.verdict === 'supported' &&
    decision.url === direct.source.url &&
    decision.quote === direct.quote &&
    direct.verdict === 'supported'
  ) {
    dependencies.fullClaim = true;
  } else if (decision?.verdict === 'supported') {
    for (const [index, label] of (goal.must ?? []).entries()) {
      dependencies[`requirement-${index}`] =
        decision.checks?.some(
          (check) =>
            check.label === label &&
            check.proven === true &&
            !check.contradicted &&
            check.quote?.trim() &&
            current.some((item) => checkMatchesPassages(item, check)) &&
            conditionCovered(label, check.quote),
        ) ?? false;
    }
  }
  return assessExperts({ id: goal.id, criterion: goal.criterion ?? '', sources }, dependencies, history);
}

export function verifyEvidence(goal, decision) {
  if (!decision) return { evidence: 'missing', reason: 'missing-decision' };
  const review = (reason) => ({ evidence: 'unresolved', reason });
  if (!decision.valid || !['supported', 'contradicted'].includes(decision.verdict)) {
    return review('unresolved-verdict');
  }
  if (![decision.url, decision.quote].every((value) => typeof value === 'string' && value.trim())) {
    return review('missing-citation');
  }
  if (!goal.criterion || !goal.sources?.length) return review('missing-source');
  const official = goal.sources.filter((source) => source.source === 'official');
  const latest = official.map((source) => source.date).sort().at(-1);
  const current = official.filter((source) => source.date === latest);
  const source = current.find((item) => item.url === decision.url);
  if (!source) return review('unverified-source');
  const checks = decision.checks ?? [];
  const supported = checks.filter((check) => check.proven === true && !check.contradicted && check.quote);
  if (supported.some((check) => !current.some((item) => checkMatchesPassages(item, check)))) {
    return review('unverified-check');
  }
  if (
    decision.verdict === 'supported' &&
    checks.length &&
    (goal.must ?? []).some(
      (label) => !supported.some((check) => check.label === label && conditionCovered(label, check.quote)),
    )
  ) {
    return review('incomplete-goal-coverage');
  }
  const joined = [...new Set(supported.map((check) => check.quote))].join(' ');
  if (
    !source.passages.some((p) => p.text === decision.quote) &&
    !(joined === decision.quote && supported.some((check) => check.url === source.url))
  ) {
    return review('quote-mismatch');
  }
  const criterion = goal.criterion
    .split(/\b(?:preferably|optional|ideally)\b/i)[0]
    .replace(/\.\s+[^.]+(?:preferred|would be nice)\.?\s*$/i, '');
  const required = [...new Set(terms(criterion))];
  const words = new Set(terms(decision.quote));
  const overlap = required.filter((word) => words.has(word)).length;
  if (!required.length || overlap < Math.min(2, required.length)) return review('insufficient-overlap');
  const limit = compareLimit(criterion, decision.quote);
  const status = decision.quote.replace(
    /\bnot (?:yet )?(?:closed|expired|suspended|withdrawn|unavailable|ineligible)\b/gi,
    'active',
  );
  const negative =
    /\b(closed|expired|suspended|withdrawn|unavailable|fully booked|forbidden|prohibited|unpaid|ineligible|cancelled|not allowed|students only|no longer)\b/i.test(
      status,
    );
  const uncertain = /\b(undecided|unconfirmed|pending|to be determined|on request)\b/i.test(decision.quote);
  if (uncertain || limit === 'unknown') return review('uncertain-evidence');
  if (negative || limit === 'contradicted') {
    if (decision.verdict !== 'contradicted') return review(negative ? 'negative-evidence' : 'limit-conflict');
  } else if (decision.verdict === 'contradicted') {
    return review('no-explicit-contradiction');
  } else if (!conditionCovered(criterion, joined || decision.quote)) {
    return review('incomplete-goal-coverage');
  }
  return { evidence: 'cited', reason: 'checks-passed' };
}
