import { describe, expect, it } from 'vitest';
import { advance, FRESH } from '../../bench/task';
import { CASE_IDS, CASES, changesNothing, DETECTIVE_KEEP, DETECTIVE_TASK, PASS, rateOf, REPAIR_IDS, repaired, withFile, type CaseId, type RepairId, type Script } from './detective/cases';
import { batchRow, changeOne, EXHIBITS, shuffleEarlier, translation } from './detective/evidence';
import { createTrainer, isComplete, unpredictable, work, type Trainer } from './gpt/trainer';

/** Real training runs, a few seconds each. */
const LONG = 90_000;

const CURES: Record<CaseId, RepairId> = { record: 'mask', almost: 'targets', slow: 'positions' };

describe('the detective', () => {
  function replay(script: Script): Trainer {
    const trainer = createTrainer(script.spec);
    while (!isComplete(trainer.report, script.steps)) work(trainer, rateOf(script, trainer.report));
    return trainer;
  }
  const right = (trainer: Trainer) => trainer.report.check!.right.filter(Boolean).length;
  const loss = (trainer: Trainer) => trainer.report.validation[trainer.report.validation.length - 1][1];

  const evidence: Record<CaseId, (sick: Trainer) => void> = {
    record: (sick) => {
      expect(loss(sick)).toBeLessThan(unpredictable() / 3);
      const { moved, at } = changeOne(sick.gpt, EXHIBITS[0], 14);
      expect(Math.max(...moved.slice(0, at))).toBeGreaterThan(0.2);
    },
    almost: (sick) => {
      const { moved, at } = changeOne(sick.gpt, EXHIBITS[0], 14);
      expect(Math.max(...moved.slice(0, at))).toBe(0);
      expect(shuffleEarlier(sick.gpt, EXHIBITS[0], 20).moved).toBeGreaterThan(0.5);
      const { input, target } = batchRow(CASES.almost.script.spec.shift);
      expect(target.slice(0, 5)).toEqual(input.slice(2, 7));
    },
    slow: (sick) => {
      expect(shuffleEarlier(sick.gpt, EXHIBITS[0], 20).moved).toBeLessThan(1e-9);
      expect(loss(sick)).toBeGreaterThan(0.9);
    },
  };
  /** The repair that somebody would try first who only looks at the numbers. */
  const tempting = { record: 'rate', almost: 'wider', slow: 'longer' } as const;

  describe.each(CASE_IDS)('%s', (id) => {
    it('cannot be used as it is, and shows why', { timeout: LONG }, () => {
      const sick = replay(CASES[id].script);
      expect(right(sick)).toBeLessThan(PASS / 2);
      evidence[id](sick);
    });

    it('is healed by one repair', { timeout: LONG }, () => {
      const healed = replay(repaired(CASES[id].script, CURES[id]));
      expect(right(healed)).toBeGreaterThanOrEqual(PASS);
      expect(translation(healed.gpt, EXHIBITS[0]).length).toBeGreaterThan(0);
    });

    it('is not healed by the tempting one', { timeout: LONG }, () => {
      expect(right(replay(repaired(CASES[id].script, tempting[id])))).toBeLessThan(PASS);
    });
  });

  it('says so when a repair changes nothing', () => {
    expect(CASE_IDS.map((id) => REPAIR_IDS.filter((repair) => changesNothing(id, repair)).length)).toEqual([2, 2, 2]);
    for (const id of CASE_IDS) expect(changesNothing(id, CURES[id])).toBe(false);
  });

  it('is finished only when all three are repaired', () => {
    const start = DETECTIVE_TASK.start();
    const heal = (ids: readonly CaseId[]) => ids.reduce((state, id) => withFile(state, id, { repair: CURES[id], tried: [CURES[id]], written: PASS }), start);
    expect(advance(DETECTIVE_TASK, FRESH, start).reached).toEqual([]);
    expect(advance(DETECTIVE_TASK, FRESH, heal(['record', 'slow'])).finished).toBe(false);
    expect(advance(DETECTIVE_TASK, FRESH, heal(CASE_IDS)).finished).toBe(true);
    const back = DETECTIVE_KEEP.unpack(JSON.parse(JSON.stringify(DETECTIVE_KEEP.pack(heal(['record'])))))!;
    expect(back.files.record).toMatchObject({ repair: 'mask', written: PASS });
  });

  it('lets a repair be tried again that was cut off by a reload', () => {
    const cut = withFile(DETECTIVE_TASK.start(), 'slow', { repair: 'positions', tried: ['wider', 'positions'], written: null });
    expect(DETECTIVE_KEEP.unpack(JSON.parse(JSON.stringify(DETECTIVE_KEEP.pack(cut))))!.files.slow).toMatchObject({ repair: null, tried: ['wider'] });
    for (const raw of [null, 0, {}, { open: 'other', files: [] }]) expect(DETECTIVE_KEEP.unpack(raw)).toBeNull();
  });
});
