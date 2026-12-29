import { L, useT } from '@techverse/i18n';
import { Check, Choice, Pick, Section, Slider } from '../../../bench';
import { num } from '../../../text';
import { brief, seconds } from '../figures';
import type { Policy, Route } from './engine';
import { CACHE_NAME, FALLBACK_NAME, MODEL_NAME, ROUTE_NAME } from './names';
import { CACHES, FALLBACKS, RANGE, ROUTES } from './task';
import { KIND_NAME, KINDS, MODEL_IDS, MODELS, type KindId } from './world';

const TEXT = {
  routes: L('Main routes', 'Tuyến chính'),
  cache: L('Answer cache for short questions', 'Cache câu trả lời cho câu hỏi ngắn'),
  kind: L('Kind', 'Loại'),
  threshold: L('Least similarity', 'Độ tương đồng tối thiểu'),
  trouble: L('When a model fails', 'Khi mô hình gặp lỗi'),
  timeout: L('Give up without a first token after', 'Bỏ cuộc nếu chưa có token đầu tiên sau'),
  retries: L('Retries at the same model', 'Số lần thử lại ở cùng mô hình'),
  retriesNote: L('Each one waits a random time first, longer from try to try.', 'Mỗi lần chờ một khoảng ngẫu nhiên trước, lần sau dài hơn lần trước.'),
  fallback: L('Then go to', 'Sau đó chuyển sang'),
  breaker: L('Circuit breaker', 'Circuit breaker'),
  breakerNote: L('After 5 failures in a row the model gets no requests for 30 seconds, then one as a test.', 'Sau 5 lỗi liên tiếp, mô hình không nhận yêu cầu trong 30 giây, rồi nhận một yêu cầu để thử.'),
  limit: L('Limit per client', 'Giới hạn mỗi client'),
  limitNote: L('A token bucket for each client. What does not fit is refused.', 'Mỗi client có một token bucket riêng. Phần vượt quá bị từ chối.'),
  none: L('none', 'không có'),
  perMinute: L('{n}k tokens/min', '{n}k token/phút'),
  models: L('Prices, speed and quality of the four models', 'Giá, tốc độ và chất lượng của bốn mô hình'),
  head: {
    model: L('Model', 'Mô hình'),
    price: L('Input / output per million', 'Input / output mỗi triệu'),
    first: L('First token, short question', 'Token đầu, câu hỏi ngắn'),
    right: L('Right answers: questions / documents / agent', 'Trả lời đúng: câu hỏi / tài liệu / agent'),
    limit: L('Provider limit', 'Giới hạn của nhà cung cấp'),
  },
  cascadeNote: L(
    'A cascade lets North small write the answer, checks it for half a second, and sends doubtful cases to North large. The check catches 60% of the wrong answers and doubts 10% of the right ones. All prices and shares are invented.',
    'Cascade để North nhỏ viết câu trả lời, kiểm tra trong nửa giây, rồi gửi các ca đáng ngờ cho North lớn. Bước kiểm tra bắt được 60% câu sai và nghi oan 10% câu đúng. Mọi mức giá và tỷ lệ đều là số tự đặt.',
  ),
};

interface PolicyPanelProps {
  policy: Policy;
  onChange: (change: Partial<Policy>) => void;
  onRoute: (kind: KindId, route: Route) => void;
}

export function PolicyPanel({ policy, onChange, onRoute }: PolicyPanelProps) {
  const t = useT();
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Section title={t(TEXT.routes)}>
        <div className="flex flex-col gap-2">
          {KINDS.map((kind) => (
            <Pick key={kind} label={t(KIND_NAME[kind])} value={policy.routes[kind]} options={ROUTES.map((value) => ({ value, label: t(ROUTE_NAME[value]) }))} onChange={(route) => onRoute(kind, route)} />
          ))}
        </div>
      </Section>
      <Section title={t(TEXT.cache)}>
        <div className="flex flex-col gap-2">
          <Choice label={t(TEXT.kind)} value={policy.cache} options={CACHES.map((value) => ({ value, label: t(CACHE_NAME[value]) }))} onChange={(cache) => onChange({ cache })} />
          <Slider label={t(TEXT.threshold)} value={policy.threshold} {...RANGE.threshold} disabled={policy.cache !== 'semantic'} format={(value) => t(num(value, 3))} onChange={(threshold) => onChange({ threshold })} />
        </div>
      </Section>
      <Section title={t(TEXT.trouble)}>
        <div className="flex flex-col gap-2.5">
          <Slider label={t(TEXT.timeout)} value={policy.timeout} {...RANGE.timeout} format={(value) => `${value} s`} onChange={(timeout) => onChange({ timeout })} />
          <Slider label={t(TEXT.retries)} value={policy.retries} {...RANGE.retries} note={t(TEXT.retriesNote)} onChange={(retries) => onChange({ retries })} />
          <Pick label={t(TEXT.fallback)} value={policy.fallback} options={FALLBACKS.map((value) => ({ value, label: t(FALLBACK_NAME[value]) }))} onChange={(fallback) => onChange({ fallback })} />
          <Check label={t(TEXT.breaker)} checked={policy.breaker} note={t(TEXT.breakerNote)} onChange={(breaker) => onChange({ breaker })} />
          <Slider label={t(TEXT.limit)} value={policy.limit} {...RANGE.limit} format={(value) => (value === 0 ? t(TEXT.none) : t(TEXT.perMinute, { n: value / 1_000 }))} note={t(TEXT.limitNote)} onChange={(limit) => onChange({ limit })} />
        </div>
      </Section>
    </div>
  );
}

export function ModelTable() {
  const t = useT();
  const { head } = TEXT;
  return (
    <details className="rounded-xl border border-line bg-night-950/40 px-3 py-2 text-xs text-ink-dim">
      <summary className="cursor-pointer font-display text-[13px] font-semibold text-ink">{t(TEXT.models)}</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[520px] text-left">
          <thead className="text-[11px] text-ink-mute">
            <tr>
              {[head.model, head.price, head.first, head.right, head.limit].map((title) => (
                <th key={title.en} scope="col" className="py-1 pr-3 align-bottom font-normal">
                  {t(title)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="font-mono">
            {MODEL_IDS.map((id) => {
              const model = MODELS[id];
              return (
                <tr key={id} className="border-t border-line/60">
                  <th scope="row" className="py-1 pr-3 font-sans font-semibold text-ink">
                    {t(MODEL_NAME[id])}
                  </th>
                  <td className="py-1 pr-3">
                    ${t(brief(model.price.input, 2))} / ${t(brief(model.price.output, 2))}
                  </td>
                  <td className="py-1 pr-3">{t(seconds(model.start + 900 / model.reading))}</td>
                  <td className="py-1 pr-3">{KINDS.map((kind) => `${Math.round(model.right[kind] * 100)}%`).join(' / ')}</td>
                  <td className="py-1">{t(TEXT.perMinute, { n: model.tokensPerMinute / 1_000 })}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 leading-relaxed">{t(TEXT.cascadeNote)}</p>
    </details>
  );
}
