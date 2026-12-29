import type { Building } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { unit } from '../../unit';

const ID = 'llmops-tower';

export const building: Building = {
  id: ID,
  site: ID,
  status: 'open',
  name: L('LLMOps Tower', 'Tháp LLMOps'),
  summary: L('How AI features are run day and night: one gateway, a bill you understand, traces that explain, and models that stay right.', 'Vận hành tính năng AI ngày và đêm: một gateway, một hoá đơn hiểu được, những trace biết giải thích, và những mô hình luôn đúng.'),
  topics: [
    L('AI gateways: keys, budgets and token buckets', 'AI gateway: khoá, ngân sách và token bucket'),
    L('Timeouts, retries with jitter, breakers and fallbacks', 'Timeout, thử lại có jitter, circuit breaker và fallback'),
    L('Input, cached, output and thinking tokens on one bill', 'Token đầu vào, cache, đầu ra và suy nghĩ trên một hoá đơn'),
    L('Exact and semantic caches, and the wrong hit', 'Cache chính xác, cache ngữ nghĩa, và lần trúng sai'),
    L('Routers, cascades and the price of a solved task', 'Router, cascade và giá của một việc giải quyết xong'),
    L('Traces and OpenTelemetry’s names for generative AI', 'Trace và các tên của OpenTelemetry cho AI tạo sinh'),
    L('Error budgets, alarms and retired models', 'Ngân sách lỗi, cảnh báo và mô hình bị ngừng'),
    L('Training/serving skew and model registries', 'Training/serving skew và model registry'),
    L('Drift, PSI by hand and when to train again', 'Drift, tính tay PSI và khi nào huấn luyện lại'),
  ],
  load: () => import('./index').then((m) => m.content),
  units: [
    unit(ID, 'the-ai-gateway', 'theory', 17, L('One door to every model', 'Một cửa cho mọi mô hình'), L('What an AI gateway does: token buckets by hand, three clocks for a timeout, why retries multiply, fallbacks that work, and when to build one.', 'AI gateway làm những gì: tính tay token bucket, ba chiếc đồng hồ của timeout, vì sao thử lại nhân lên, fallback thật sự dùng được, và khi nào nên tự làm.')),
    unit(ID, 'a-request-through-the-gateway', 'visualization', 10, L('Three requests through the gateway', 'Ba yêu cầu đi qua gateway'), L('Follow a streamed answer, an outage without an error message, and a cache hit that looks perfect and is wrong.', 'Đi theo một câu trả lời dạng luồng, một sự cố không có thông báo lỗi, và một lần trúng cache trông hoàn hảo mà lại sai.')),
    unit(ID, 'what-an-answer-costs', 'theory', 17, L('What an answer costs', 'Một câu trả lời tốn bao nhiêu'), L('A monthly bill by hand, when a semantic cache loses money, what a cascade costs and achieves, and why the price per token misleads.', 'Tính tay hoá đơn tháng, khi nào cache ngữ nghĩa bị lỗ, cascade tốn gì và được gì, và vì sao giá mỗi token dễ gây hiểu lầm.')),
    unit(ID, 'gateway-console', 'lab', 30, L('The gateway console', 'Bàn điều khiển gateway'), L('Set routes, cache, limits, timeouts and fallbacks for live traffic, then let your policy face a night with an outage, a rush and a script gone wild.', 'Đặt tuyến, cache, giới hạn, timeout và fallback cho lưu lượng đang chạy, rồi để chính sách của bạn đối mặt một đêm có sự cố, đợt dồn dập và một script chạy loạn.')),
    unit(ID, 'seeing-inside', 'theory', 17, L('Seeing inside', 'Nhìn vào bên trong'), L('Traces of agents, the OpenTelemetry names as of December 2026, sampling, private texts, alarms worth waking up for, and the first hour of an incident.', 'Trace của agent, các tên của OpenTelemetry tính tới tháng 12 năm 2026, lấy mẫu, nội dung riêng tư, cảnh báo đáng thức dậy, và giờ đầu của một sự cố.')),
    unit(ID, 'the-runaway-bill', 'challenge', 25, L('The runaway bill', 'Hoá đơn mất kiểm soát'), L('Thirteen times the cost overnight, with no more customers. Search costs, traces and changes, repair the cause, and survive the next day.', 'Chi phí gấp mười ba lần sau một đêm mà không thêm khách nào. Hãy lục chi phí, trace và danh sách thay đổi, sửa đúng nguyên nhân, và trụ được qua ngày kế tiếp.')),
    unit(ID, 'mlops-for-tables', 'theory', 17, L('Models on tables', 'Những mô hình trên bảng dữ liệu'), L('The life of a classic model: features computed twice, a registry entry, PSI by hand, what drift means, and which weeks to train on.', 'Vòng đời của một mô hình cổ điển: đặc trưng tính hai lần, một mục trong registry, tính tay PSI, drift nghĩa là gì, và nên huấn luyện trên tuần nào.')),
    unit(ID, 'drift-watch', 'lab', 25, L('Drift watch', 'Ca trực drift'), L('Look after a fraud model for 26 weeks: set the alarms, tell a sale from a broken pipeline and from a new kind of fraud, and train on the right weeks.', 'Trông một mô hình chống gian lận trong 26 tuần: đặt chuông, phân biệt đợt giảm giá với pipeline hỏng và với kiểu gian lận mới, rồi huấn luyện trên đúng các tuần.')),
  ],
};
