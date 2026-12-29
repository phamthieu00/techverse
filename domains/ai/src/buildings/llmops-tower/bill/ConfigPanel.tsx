import { L, useT, type LocalizedText } from '@techverse/i18n';
import { cx } from '@techverse/ui';
import { Pick, Section } from '../../../bench';
import { num } from '../../../text';
import { TODAY, type Config } from './engine';
import { OPTIONS } from './task';
import { CHANGES } from './words';
import { SERVICE_IDS, SERVICES } from './world';

const seconds = (value: number) => L(`${value} seconds`, `${value} giây`);
const times = (value: number) => (value === 0 ? L('never', 'không bao giờ') : value === 1 ? L('once', 'một lần') : L(`${value} times`, `${value} lần`));

interface Field<K extends keyof Config> {
  key: K;
  name: LocalizedText;
  option: (value: Config[K]) => LocalizedText;
  note?: LocalizedText;
}

const field = <K extends keyof Config>(entry: Field<K>) => entry;

const GROUPS = [
  {
    title: L('Gateway', 'Gateway'),
    fields: [
      field({ key: 'timeout', name: L('Waits for a complete answer', 'Chờ một câu trả lời hoàn chỉnh'), option: seconds, note: L('On every route.', 'Trên mọi tuyến.') }),
      field({ key: 'contractTimeout', name: L('Exception for contract-reader', 'Ngoại lệ cho contract-reader'), option: (value) => (value === 0 ? L('none', 'không có') : seconds(value)) }),
      field({ key: 'gatewayRetries', name: L('Tries again after a failure', 'Thử lại sau khi hỏng'), option: times, note: L('Then the spare route, if the service has one.', 'Sau đó tới tuyến dự phòng, nếu dịch vụ có.') }),
      field({ key: 'back', name: L('Returns from the spare route', 'Quay về từ tuyến dự phòng'), option: (value) => (value === 'probe' ? L('by itself, after a test request each minute', 'tự động, sau một yêu cầu thử mỗi phút') : L('when somebody resets it by hand', 'khi có người đặt lại bằng tay')), note: L('A route moves there after 5 failed requests in a row.', 'Tuyến chuyển sang đó sau 5 yêu cầu hỏng liên tiếp.') }),
      field({ key: 'cap', name: L('Daily cap', 'Trần chi tiêu mỗi ngày'), option: (value) => (value === 0 ? L('none', 'không có') : L(`$${value}`, `$${value}`)), note: L('Above it every request is refused.', 'Vượt quá thì mọi yêu cầu bị từ chối.') }),
    ],
  },
  {
    title: L('Client library and queue', 'Thư viện client và hàng đợi'),
    fields: [
      field({ key: 'sdkRetries', name: L('Library tries again', 'Thư viện thử lại'), option: times, note: L('In all three services.', 'Trong cả ba dịch vụ.') }),
      field({ key: 'deliveries', name: L('Queue hands out a contract', 'Hàng đợi giao một hợp đồng'), option: (value) => (value === 1 ? L('once', 'một lần') : L(`up to ${value} times, 5 minutes apart`, `tối đa ${value} lần, cách nhau 5 phút`)) }),
    ],
  },
  {
    title: L('Services', 'Dịch vụ'),
    fields: [
      field({ key: 'contractModel', name: L('Model of contract-reader', 'Mô hình của contract-reader'), option: (value) => (value === 'large' ? L('main-large', 'main-large') : L('main-small', 'main-small')) }),
      field({ key: 'maxSteps', name: L('Step limit of refund-agent', 'Giới hạn số bước của refund-agent'), option: (value) => L(`${value} steps`, `${value} bước`) }),
    ],
  },
] as const;

const TEXT = {
  changed: L('changed', 'đã đổi'),
  changes: L('List of changes', 'Danh sách thay đổi'),
  services: L('The three services', 'Ba dịch vụ'),
  perDay: L('about {n} a day', 'khoảng {n} mỗi ngày'),
};

function Setting<K extends keyof Config>({ entry, config, onChange }: { entry: Field<K>; config: Config; onChange: (change: Partial<Config>) => void }) {
  const t = useT();
  const { key, name, option, note } = entry;
  const values = OPTIONS[key] as unknown as readonly Config[K][];
  const changed = config[key] !== TODAY[key];
  return (
    <Pick
      label={changed ? `${t(name)} (${t(TEXT.changed)})` : t(name)}
      value={String(config[key])}
      options={values.map((value) => ({ value: String(value), label: t(option(value)) }))}
      onChange={(text) => {
        const value = values.find((candidate) => String(candidate) === text);
        if (value !== undefined) onChange({ [key]: value } as unknown as Partial<Config>);
      }}
      note={note && t(note)}
    />
  );
}

export function ConfigPanel({ config, onChange }: { config: Config; onChange: (change: Partial<Config>) => void }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-4">
      {GROUPS.map((group) => (
        <Section key={group.title.en} title={t(group.title)}>
          <div className="flex flex-col gap-2.5">
            {group.fields.map((entry) => (
              <Setting key={entry.key} entry={entry as Field<keyof Config>} config={config} onChange={onChange} />
            ))}
          </div>
        </Section>
      ))}
    </div>
  );
}

export function ChangeLog() {
  const t = useT();
  return (
    <Section title={t(TEXT.changes)}>
      <ol className="flex flex-col">
        {CHANGES.map((entry, i) => (
          <li key={entry.when.en} className={cx('py-1.5 text-xs leading-relaxed', i > 0 && 'border-t border-line/60')}>
            <div className="flex flex-wrap justify-between gap-x-3 font-mono text-[11px] text-ink-mute">
              <span>{t(entry.when)}</span>
              <span>{entry.who}</span>
            </div>
            <p className="text-ink-dim">{t(entry.what)}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

export function ServiceList() {
  const t = useT();
  return (
    <Section title={t(TEXT.services)}>
      <ul className="flex flex-col gap-2 text-xs leading-relaxed text-ink-dim">
        {SERVICE_IDS.map((id) => (
          <li key={id}>
            <span className="font-mono text-ink">{SERVICES[id].name}</span>, {t(TEXT.perDay, { n: t(num(SERVICES[id].perDay)) })}. {t(SERVICES[id].about)}
          </li>
        ))}
      </ul>
    </Section>
  );
}
