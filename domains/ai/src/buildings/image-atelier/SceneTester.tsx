import { memo, useMemo, useState } from 'react';
import { L, useT } from '@techverse/i18n';
import { Badge, Button } from '@techverse/ui';
import { Bars, Check, Choice, Section, Slider } from '../../bench';
import { num } from '../../text';
import { chanceBlocked, evidence, photograph, type Candidate } from './gate';
import { Picture } from './Picture';

const TEXT = {
  title: L('Test corner: a scene of your own', 'Góc thử nghiệm: một cảnh của riêng bạn'),
  note: L('The scene stays the same until you ask for another one, so you can change one thing at a time.', 'Cảnh được giữ nguyên cho tới khi bạn yêu cầu cảnh khác, nên bạn có thể thay đổi từng thứ một.'),
  scene: L('The camera picture', 'Ảnh từ camera'),
  obstacle: L('Something is in the way', 'Có vật chắn lối'),
  rain: L('Streaks of rain', 'Các vệt mưa'),
  light: L('Light', 'Ánh sáng'),
  lightNote: L('Noon is about 1.0, a rainy day or the evening about 0.45.', 'Buổi trưa khoảng 1,0, ngày mưa hoặc buổi tối khoảng 0,45.'),
  another: L('Another scene', 'Cảnh khác'),
  model: L('Ask', 'Hỏi'),
  first: L('The model in service', 'Mô hình đang chạy'),
  yours: L('Your new model', 'Mô hình mới của bạn'),
  chance: L('Probability of blocked', 'Xác suất bị chắn'),
  blocked: L('blocked', 'bị chắn'),
  free: L('free', 'trống'),
  gate: L('The model says: {what}', 'Mô hình báo: {what}'),
  right: L('right', 'đúng'),
  wrong: L('wrong', 'sai'),
  evidence: L('Pixels that push towards blocked or free', 'Pixel đẩy về phía bị chắn hoặc trống'),
  evidenceNote: L('Blue pushes towards blocked, pink towards free.', 'Màu xanh đẩy về phía bị chắn, màu hồng về phía trống.'),
};

interface SceneTesterProps {
  first: Candidate;
  /** The learner's own model, once it is trained. */
  candidate: Candidate | null;
  cameraNormalises: boolean;
}

/** One scene in which every single thing can be changed, and the answer of a model to it. */
export const SceneTester = memo(function SceneTester({ first, candidate, cameraNormalises }: SceneTesterProps) {
  const t = useT();
  const [seed, setSeed] = useState(1);
  const [blocked, setBlocked] = useState(false);
  const [rain, setRain] = useState(true);
  const [light, setLight] = useState(0.45);
  const [asked, setAsked] = useState<'first' | 'yours'>('first');
  const own = asked === 'yours' && candidate !== null;
  const model = own ? candidate : first;
  const normalise = own && cameraNormalises;
  const img = useMemo(() => photograph({ seed: 70_000 + seed, blocked, rain, light }), [seed, blocked, rain, light]);
  const chance = chanceBlocked(model, img.data, normalise);
  const map = useMemo(() => evidence(model, img.data, normalise), [model, img, normalise]);
  const says = chance > 0.5;
  return (
    <Section title={t(TEXT.title)}>
      <p className="mb-3 text-xs text-ink-mute">{t(TEXT.note)}</p>
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="grid grid-cols-2 gap-3">
          <figure>
            <Picture img={img} label={t(TEXT.scene)} />
            <figcaption className="mt-1 text-[11px] text-ink-mute">{t(TEXT.scene)}</figcaption>
          </figure>
          <figure>
            <Picture img={map} look="signed" label={t(TEXT.evidence)} />
            <figcaption className="mt-1 text-[11px] leading-snug text-ink-mute">{t(TEXT.evidenceNote)}</figcaption>
          </figure>
          <div className="col-span-2" role="status">
            <p className="mb-1.5 flex flex-wrap items-center gap-2 text-[13px] text-ink">
              {t(TEXT.gate, { what: t(says ? TEXT.blocked : TEXT.free) })}
              <Badge tone={says === blocked ? 'good' : 'bad'}>{t(says === blocked ? TEXT.right : TEXT.wrong)}</Badge>
            </p>
            <Bars label={t(TEXT.chance)} max={1} bars={[{ id: 'blocked', name: t(TEXT.blocked), value: chance, text: `${t(num(chance * 100, 1))}%` }]} />
          </div>
        </div>
        <div className="flex flex-col gap-3">
          <Slider label={t(TEXT.light)} value={light} min={0.3} max={1.1} step={0.05} format={(value) => t(num(value, 2))} onChange={setLight} note={t(TEXT.lightNote)} />
          <Check label={t(TEXT.rain)} checked={rain} onChange={setRain} />
          <Check label={t(TEXT.obstacle)} checked={blocked} onChange={setBlocked} />
          {candidate && <Choice label={t(TEXT.model)} value={asked} options={[{ value: 'first', label: t(TEXT.first) }, { value: 'yours', label: t(TEXT.yours) }]} onChange={setAsked} />}
          <div>
            <Button size="sm" icon="sync" onClick={() => setSeed(seed + 1)}>
              {t(TEXT.another)}
            </Button>
          </div>
        </div>
      </div>
    </Section>
  );
});
