import { hasInlineMarks, isComplete, localize, LOCALES } from '@techverse/i18n';
import { defaultLabConfig, validateTrace, type Label, type Trace } from '@techverse/lab-engine';
import type { DomainManifest, Lesson, LessonBlock, UnitContent, UnitMeta } from './types';

/**
 * Loads everything behind a domain's open buildings and checks it against the
 * contract: units exist and match their metadata, lessons have the same
 * structure in every language, traces are playable and deterministic, labs
 * run from their defaults, and challenges can actually be solved.
 *
 * Returns human-readable problems; an empty list means the domain is sound.
 * Every domain package runs this in its own test.
 */
export async function auditDomainContent(manifest: DomainManifest): Promise<string[]> {
  const problems: string[] = [];
  for (const district of manifest.districts) {
    for (const building of district.buildings) {
      const where = `${manifest.id}.${building.id}`;
      problems.push(...plainOnly(`${where} name`, building.name), ...plainOnly(`${where} summary`, building.summary));
      if (building.status !== 'open') continue;
      if (!building.load) {
        problems.push(`${where}: open building has no loader`);
        continue;
      }
      const content = await building.load();
      const expected = new Set(building.units.map((unit) => unit.id));
      for (const id of Object.keys(content.units)) {
        if (!expected.has(id)) problems.push(`${where}: content has unit ${id} that the manifest does not list`);
      }
      for (const unit of building.units) {
        problems.push(...plainOnly(`${unit.id} title`, unit.title), ...plainOnly(`${unit.id} summary`, unit.summary));
        const entry = content.units[unit.id];
        if (!entry) {
          problems.push(`${unit.id}: no content`);
          continue;
        }
        problems.push(...(await auditUnit(unit, entry)).map((problem) => `${unit.id}: ${problem}`));
      }
    }
  }
  return problems;
}

async function auditUnit(unit: UnitMeta, content: UnitContent): Promise<string[]> {
  if (content.kind !== 'custom' && content.kind !== unit.kind) {
    return [`manifest says ${unit.kind} but content is ${content.kind}`];
  }
  switch (content.kind) {
    case 'custom':
      return [];
    case 'theory': {
      const lessons = await Promise.all(LOCALES.map((locale) => content.load(locale)));
      const problems = lessons.flatMap((lesson, index) => lessonProblems(lesson).map((problem) => `[${LOCALES[index]}] ${problem}`));
      const [first, ...rest] = lessons.map(lessonShape);
      rest.forEach((shape, index) => {
        if (shape !== first) problems.push(`lesson structure differs between ${LOCALES[0]} and ${LOCALES[index + 1]}`);
      });
      return problems;
    }
    case 'visualization': {
      const problems: string[] = [];
      if (content.scenarios.length === 0) problems.push('no scenarios');
      if (!isComplete(content.intro)) problems.push('intro is missing a translation');
      const ids = new Set<string>();
      for (const scenario of content.scenarios) {
        if (ids.has(scenario.id)) problems.push(`duplicate scenario ${scenario.id}`);
        ids.add(scenario.id);
        if (!isComplete(scenario.label)) problems.push(`scenario ${scenario.id}: label is missing a translation`);
        problems.push(...plainOnly(`scenario ${scenario.id} label`, scenario.label));
        const trace = scenario.build();
        problems.push(...traceProblems(trace).map((problem) => `scenario ${scenario.id}: ${problem}`));
        if (JSON.stringify(scenario.build()) !== JSON.stringify(trace)) {
          problems.push(`scenario ${scenario.id}: not deterministic`);
        }
      }
      return problems;
    }
    case 'lab': {
      const { lab } = content;
      const problems: string[] = [];
      if (!isComplete(lab.goal) || !isComplete(lab.brief)) problems.push('goal or brief is missing a translation');
      const config = defaultLabConfig(lab);
      const trace = lab.simulate(config);
      problems.push(...traceProblems(trace).map((problem) => `default run: ${problem}`));
      const checks = lab.evaluate(trace, config);
      if (checks.length === 0) problems.push('lab has no expected results');
      for (const check of checks) {
        if (!isComplete(check.label)) problems.push(`check ${check.id}: label is missing a translation`);
      }
      if (JSON.stringify(lab.simulate(config)) !== JSON.stringify(trace)) problems.push('default run is not deterministic');
      return problems;
    }
    case 'challenge': {
      const { challenge } = content;
      const problems: string[] = [];
      for (const [name, text] of [['brief', challenge.brief], ['objective', challenge.objective], ['solution', challenge.solution]] as const) {
        if (!isComplete(text)) problems.push(`${name} is missing a translation`);
      }
      const symptom = challenge.symptom();
      problems.push(...traceProblems(symptom).map((problem) => `symptom: ${problem}`));
      if (symptom.outcome.ok) problems.push('the symptom trace succeeds, so there is nothing to fix');
      if (challenge.diagnostics.length === 0) problems.push('no diagnostics');
      for (const diagnostic of challenge.diagnostics) {
        if (diagnostic.run().trim() === '') problems.push(`diagnostic ${diagnostic.id}: empty output`);
      }
      if (challenge.hints.length === 0) problems.push('no hints');
      let solvable = false;
      for (const fix of challenge.fixes) {
        const attempt = challenge.attempt(fix.id);
        solvable ||= attempt.solved;
        problems.push(...traceProblems(attempt.trace).map((problem) => `fix ${fix.id}: ${problem}`));
        if (attempt.solved !== attempt.trace.outcome.ok) problems.push(`fix ${fix.id}: solved flag disagrees with the trace outcome`);
        if (!isComplete(attempt.feedback)) problems.push(`fix ${fix.id}: feedback is missing a translation`);
      }
      if (!solvable) problems.push('no fix solves the challenge');
      return problems;
    }
  }
}

/** A plain string counts as complete: it is meant to read the same in every language. */
function incomplete(text: Label | undefined): boolean {
  return text !== undefined && typeof text !== 'string' && !isComplete(text);
}

/** Names and titles are printed as they are, so an inline mark would show up as a stray backtick. */
function plainOnly(what: string, text: Label | undefined): string[] {
  return text && LOCALES.some((locale) => hasInlineMarks(localize(text, locale))) ? [`${what}: is shown as plain text, so it cannot use inline marks`] : [];
}

/** `validateTrace` plus the checks that need translations. */
export function traceProblems(trace: Trace): string[] {
  const problems = validateTrace(trace);
  if (trace.steps.length === 0) problems.push('trace has no steps');
  if (!isComplete(trace.title)) problems.push('trace title is missing a translation');
  if (!isComplete(trace.outcome.summary)) problems.push('outcome summary is missing a translation');
  problems.push(...plainOnly('trace title', trace.title));
  for (const node of trace.nodes) {
    if (!isComplete(node.label)) problems.push(`node ${node.id}: label is missing a translation`);
    if (incomplete(node.caption)) problems.push(`node ${node.id}: caption is missing a translation`);
    problems.push(...plainOnly(`node ${node.id} label`, node.label), ...plainOnly(`node ${node.id} caption`, node.caption));
  }
  for (const link of trace.links) {
    if (incomplete(link.label)) problems.push(`link ${link.id}: label is missing a translation`);
    problems.push(...plainOnly(`link ${link.id} label`, link.label));
  }
  trace.steps.forEach((step, index) => {
    problems.push(...plainOnly(`step ${index} phase`, step.phase));
    if (!isComplete(step.title) || !isComplete(step.detail) || incomplete(step.phase)) {
      problems.push(`step ${index}: text is missing a translation`);
    }
    for (const panel of step.state ?? []) {
      const labels: Label[] = [...(panel.columns ?? []), ...panel.rows.flatMap((row) => (Array.isArray(row) ? row : [row.label, row.value]))];
      if (!isComplete(panel.title) || labels.some(incomplete)) problems.push(`step ${index}: state panel ${panel.id} is missing a translation`);
    }
    for (const layer of step.packet?.layers ?? []) {
      for (const field of layer.fields) {
        if (incomplete(field.note)) problems.push(`step ${index}: packet field ${field.name} note is missing a translation`);
      }
    }
  });
  return problems;
}

function lessonProblems(lesson: Lesson): string[] {
  const problems: string[] = [];
  if (lesson.blocks.length === 0) problems.push('lesson has no blocks');
  if (lesson.check.length === 0) problems.push('lesson has no knowledge check');
  lesson.check.forEach((question, index) => {
    if (question.options.length < 2) problems.push(`question ${index + 1}: needs at least two options`);
    if (!Number.isInteger(question.answer) || question.answer < 0 || question.answer >= question.options.length) {
      problems.push(`question ${index + 1}: answer index out of range`);
    }
    if (question.explanation.trim() === '') problems.push(`question ${index + 1}: no explanation`);
  });
  lesson.blocks.forEach((block, index) => {
    if (block.type === 'bitfield' && block.fields.reduce((sum, field) => sum + field.bits, 0) % block.width !== 0) {
      problems.push(`block ${index + 1}: bitfield does not fill whole rows of ${block.width} bits`);
    }
    if (block.type === 'sequence') {
      for (const message of block.messages) {
        if (!block.actors[message.from] || !block.actors[message.to]) problems.push(`block ${index + 1}: sequence message refers to a missing actor`);
      }
    }
    if (block.type === 'table' && block.rows.some((row) => row.length !== block.head.length)) {
      problems.push(`block ${index + 1}: table row width differs from its header`);
    }
  });
  return problems;
}

/** A fingerprint of a lesson's structure, ignoring its wording. */
export function lessonShape(lesson: Lesson): string {
  const blockShape = (block: LessonBlock): string => {
    switch (block.type) {
      case 'list':
        return `list:${block.items.length}`;
      case 'terms':
        return `terms:${block.items.length}`;
      case 'table':
        return `table:${block.head.length}x${block.rows.length}`;
      case 'stack':
        return `stack:${block.layers.length}`;
      case 'bitfield':
        return `bitfield:${block.width}:${block.fields.map((field) => field.bits).join(',')}`;
      case 'sequence':
        return `sequence:${block.actors.length}:${block.messages.map((message) => `${message.from}>${message.to}`).join(',')}`;
      case 'callout':
        return `callout:${block.tone}`;
      default:
        return block.type;
    }
  };
  const checks = lesson.check.map((question) => `${question.options.length}@${question.answer}`);
  return `${lesson.blocks.map(blockShape).join('|')}#${checks.join('|')}`;
}
