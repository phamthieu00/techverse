import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { halfTheInternet } from './half-the-internet';
import { lanLab } from './lan-lab';
import { joinScenario, nat64Scenario, SCENARIO_TEXT, tooBigScenario } from './scenarios';

export const content: BuildingContent = {
  units: {
    'networking.ipv6-lookout.ipv6-essentials': theoryUnit({
      en: () => import('./lessons/ipv6-essentials.en'),
      vi: () => import('./lessons/ipv6-essentials.vi'),
    }),
    'networking.ipv6-lookout.ipv6-on-the-wire': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three moments in which IPv6 behaves differently from what IPv4 has taught you. A laptop joins a network and needs no DHCP server. A phone without IPv4 opens a site without IPv6. And an upload depends on one ICMPv6 message, which a careful administrator has blocked.',
        'Ba tình huống mà IPv6 cư xử khác với những gì IPv4 đã dạy bạn. Một laptop vào mạng mà không cần máy chủ DHCP. Một điện thoại không có IPv4 mở một trang không có IPv6. Và một lần tải lên phụ thuộc vào một thông điệp ICMPv6 mà một quản trị viên cẩn thận đã chặn.',
      ),
      scenarios: [
        { id: 'join', ...SCENARIO_TEXT.join, build: joinScenario },
        { id: 'nat64', ...SCENARIO_TEXT.nat64, build: nat64Scenario },
        { id: 'too-big', ...SCENARIO_TEXT.tooBig, build: tooBigScenario },
      ],
    },
    'networking.ipv6-lookout.ipv6-lan-lab': { kind: 'lab', lab: lanLab },
    'networking.ipv6-lookout.half-the-internet': { kind: 'challenge', challenge: halfTheInternet },
  },
};
