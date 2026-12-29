import type { CustomUnitProps } from '@techverse/domain-contracts';
import { L, useLocale, useT, type LocalizedText } from '@techverse/i18n';
import { Badge, Button, cx, Icon, RichText } from '@techverse/ui';
import { BenchRoom, Choice, LineChart, Section, SERIES, Stat, StatRow, useTask, type Keep } from '../../../bench';
import { num } from '../../../text';
import { clinicTask, cured, examine, HEALTHY, PATIENT_NAME, PATIENTS, REFERRAL, TREATMENT, TREATMENTS, type Clinic as State, type Findings, type PatientId, type TreatmentId } from '../clinic';
import { TEXT } from './text';

const WORDS = {
  patient: L('Patient', 'Bệnh nhân'),
  before: L('Before treatment', 'Trước khi chữa'),
  after: L('After: {name}', 'Sau khi chữa: {name}'),
  newRight: L('New points right', 'Đoán đúng điểm mới'),
  healthy: L('healthy from {n}%', 'khoẻ từ {n}%'),
  signal: L('Gradient, layer by layer', 'Gradient theo từng lớp'),
  signalNote: L('Average size of the gradient that reaches each layer of weights. The error enters at the last layer and travels to the first.', 'Độ lớn trung bình của gradient tới được từng lớp trọng số. Sai số đi vào ở lớp cuối và truyền ngược về lớp đầu.'),
  layer: L('Layer {n}', 'Lớp {n}'),
  neurons: L('Neurons', 'Nơ-ron'),
  silent: L('Without any gradient', 'Không nhận gradient nào'),
  identical: L('All neurons the same', 'Mọi nơ-ron giống hệt nhau'),
  yes: L('yes', 'có'),
  no: L('no', 'không'),
  inputs: L('Inputs as the network receives them', 'Đầu vào mà mạng nhận được'),
  column: L('Column', 'Cột'),
  mean: L('Mean', 'Trung bình'),
  deviation: L('Deviation', 'Độ lệch chuẩn'),
  rows: L('First rows of the training table', 'Những dòng đầu của bảng huấn luyện'),
  label: L('Class', 'Lớp'),
  treat: L('Choose one treatment', 'Chọn một cách chữa'),
  works: L('Cured: {n}% of new points right.', 'Khỏi bệnh: đoán đúng {n}% điểm mới.'),
  fails: L('Not cured: {n}% of new points right.', 'Chưa khỏi: đoán đúng {n}% điểm mới.'),
};

const keep: Keep<State> = {
  pack: (state) => state,
  unpack: (raw) => {
    if (typeof raw !== 'object' || raw === null) return null;
    const { patient, given } = raw as { patient?: unknown; given?: Record<string, unknown> };
    const chosen = PATIENTS.find((id) => id === patient);
    if (!chosen || typeof given !== 'object' || given === null) return null;
    const known = PATIENTS.flatMap((id) => TREATMENTS.filter((treatment) => treatment === given[id]).map((treatment) => [id, treatment] as const));
    return { patient: chosen, given: Object.fromEntries(known) };
  },
};

/** 0.0000021 → `2.1e-6`: what matters is how many powers of ten are missing. */
function tiny(value: number): LocalizedText {
  if (value === 0 || value >= 0.001) return num(value, value === 0 ? 0 : 4);
  const en = value.toExponential(1);
  return { en, vi: en.replace('.', ',') };
}

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="text-ink-mute">
            {head.map((cell) => (
              <th key={cell} scope="col" className="border-b border-line py-1 pr-3 font-medium">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="font-mono text-ink">
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, column) => (
                <td key={column} className="border-b border-line/50 py-1 pr-3">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Report({ findings }: { findings: Findings }) {
  const t = useT();
  const { locale } = useLocale();
  const shown = (value: number, digits: number) => num(value, digits)[locale];
  const { vitals, columns, rows, history, train, test } = findings;
  const last = history.at(-1)?.step ?? 0;
  // On a scale of powers of ten: a full bar is 0.1, an empty one 0.00000001.
  const bar = (value: number) => (value > 0 ? Math.min(100, Math.max(1, ((Math.log10(value) + 8) / 7) * 100)) : 0);
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Section title={t(TEXT.curveTitle)}>
        <LineChart
          label={t(TEXT.curve, { train: shown(train.loss, 3), test: shown(test.loss, 3), step: last })}
          xLabel={t(TEXT.step)}
          yLabel={t(TEXT.loss)}
          height={190}
          y={[0, 1]}
          formatY={(value) => shown(value, 2)}
          target={{ value: Math.LN2, label: t(L('0.693: a coin toss', '0,693: như tung đồng xu')) }}
          lines={[
            { id: 'train', name: t(TEXT.trainLoss), color: SERIES[0], points: history.map((moment) => [moment.step, moment.train]) },
            { id: 'test', name: t(TEXT.testLoss), color: SERIES[1], points: history.map((moment) => [moment.step, moment.test]) },
          ]}
        />
      </Section>
      <Section title={t(WORDS.signal)}>
        <ul className="grid gap-1.5 text-xs">
          {vitals.gradients.map((size, layer) => (
            <li key={layer} className="grid grid-cols-[52px_minmax(0,1fr)_60px] items-center gap-2">
              <span className="text-ink-dim">{t(WORDS.layer, { n: layer + 1 })}</span>
              <span className="h-3 overflow-hidden rounded-r bg-night-950/60">
                <span className="block h-full rounded-r" style={{ width: `${bar(size)}%`, background: SERIES[0] }} />
              </span>
              <span className="text-right font-mono text-ink">{t(tiny(size))}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-[11px] leading-snug text-ink-mute">{t(WORDS.signalNote)}</p>
      </Section>
      <Section title={t(WORDS.neurons)}>
        <Table
          head={['', ...vitals.silent.map((_, layer) => String(layer + 1))]}
          rows={[
            [t(WORDS.silent), ...vitals.silent.map((share) => `${Math.round(share * 100)}%`)],
            [t(WORDS.identical), ...vitals.identical.map((yes) => t(yes ? WORDS.yes : WORDS.no))],
          ]}
        />
      </Section>
      <Section title={t(WORDS.inputs)}>
        <Table head={[t(WORDS.column), t(WORDS.mean), t(WORDS.deviation)]} rows={columns.map((column) => [column.name, shown(column.mean, 2), shown(column.deviation, 2)])} />
      </Section>
      <Section title={t(WORDS.rows)} className="lg:col-span-2">
        <Table head={['x', 'y', '√(x² + y²)', t(WORDS.label)]} rows={rows.map(({ x, y, label }) => [shown(x, 2), shown(y, 2), shown(Math.hypot(x, y), 2), String(label)])} />
      </Section>
    </div>
  );
}

export function Clinic(props: CustomUnitProps) {
  const t = useT();
  const { locale } = useLocale();
  const desk = useTask(clinicTask, props, keep);
  const { patient, given } = desk.state;
  const treatment = given[patient] ?? null;
  const findings = examine(patient, treatment);
  const well = treatment !== null && cured(patient, treatment);
  const percent = num(findings.test.accuracy * 100, 1)[locale];

  const give = (id: TreatmentId) => {
    if (!cured(patient, id)) desk.miss();
    desk.act((state) => ({ ...state, given: { ...state.given, [patient]: id } }));
  };
  const open = (id: PatientId) => desk.act((state) => ({ ...state, patient: id }));
  const name = (text: LocalizedText) => t(text);

  return (
    <BenchRoom desk={desk} tools={<Choice label={t(WORDS.patient)} value={patient} options={PATIENTS.map((id) => ({ value: id, label: `${name(PATIENT_NAME[id])}${given[id] && cured(id, given[id]) ? ' ✓' : ''}` }))} onChange={open} />}>
      <div className="grid gap-5">
        <p className="text-[13px] leading-relaxed text-ink-dim">{t(REFERRAL[patient])}</p>
        <StatRow>
          <Stat label={t(WORDS.newRight)} value={`${percent}%`} note={t(WORDS.healthy, { n: HEALTHY * 100 })} tone={well ? 'good' : 'bad'} />
          <Stat label={t(TEXT.trainLoss)} value={num(findings.train.loss, 3)[locale]} />
          <Stat label={t(TEXT.testLoss)} value={num(findings.test.loss, 3)[locale]} />
        </StatRow>
        {treatment && (
          <div role="status" className={cx('flex items-start gap-2 rounded-xl border px-3 py-2 text-[13px] leading-relaxed text-ink', well ? 'border-good/40 bg-good/10' : 'border-bad/40 bg-bad/10')}>
            <Icon name={well ? 'check' : 'close'} size={16} className={cx('mt-0.5 flex-none', well ? 'text-good' : 'text-bad')} />
            <div>
              <strong className="font-semibold">{t(well ? WORDS.works : WORDS.fails, { n: percent })}</strong> {!well && <RichText text={t(TREATMENT[treatment].failed)} />}
            </div>
          </div>
        )}
        <Section title={t(WORDS.treat)}>
          <div className="grid gap-2 sm:grid-cols-2">
            {TREATMENTS.map((id) => (
              <Button key={id} size="sm" className="h-auto min-h-8 justify-start py-1.5 text-left" disabled={well || treatment === id} onClick={() => give(id)}>
                {t(TREATMENT[id].name)}
              </Button>
            ))}
          </div>
        </Section>
        <div>
          <Badge className="mb-3">{treatment ? t(WORDS.after, { name: t(TREATMENT[treatment].name) }) : t(WORDS.before)}</Badge>
          <Report findings={findings} />
        </div>
      </div>
    </BenchRoom>
  );
}
