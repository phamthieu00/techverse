import { theoryUnit, type BuildingContent } from '@techverse/domain-contracts';
import { L } from '@techverse/i18n';
import { nonceTwice, patternsAndFlips, sealedRecord } from './cipher-scenarios';
import { columnLab } from './column-lab';
import { signatureMismatch } from './signature-challenge';

export const content: BuildingContent = {
  units: {
    'security.crypto-workshop.using-crypto-primer': theoryUnit({
      en: () => import('./lessons/using-crypto-primer.en'),
      vi: () => import('./lessons/using-crypto-primer.vi'),
    }),
    'security.crypto-workshop.sealed-and-broken': {
      kind: 'visualization',
      view: 'ladder',
      intro: L(
        'Three looks into a database that holds only ciphertext. A record that is **sealed** and notices every change. Two records that share a **nonce** and give each other away. And two popular modes that hide too little or notice nothing. All bytes are calculated while you watch, with a toy cipher that has the shape of the real one.',
        'Ba lần nhìn vào một database chỉ chứa ciphertext. Một bản ghi được **niêm phong** và nhận ra mọi thay đổi. Hai bản ghi dùng chung một **nonce** và làm lộ lẫn nhau. Và hai chế độ phổ biến che giấu quá ít hoặc không nhận ra gì. Mọi byte đều được tính ngay khi bạn xem, bằng một bộ mã đồ chơi có hình dạng của bộ mã thật.',
      ),
      scenarios: [
        { id: 'sealed', label: L('A sealed record', 'Một bản ghi được niêm phong'), description: L('Nonce, tag and associated data, against a flipped bit and a copied row.', 'Nonce, tag và associated data, trước một bit bị lật và một dòng bị chép.'), build: sealedRecord },
        { id: 'nonce', label: L('One nonce, two messages', 'Một nonce, hai thông điệp'), description: L('A counter restarts, and a secret message becomes readable without the key.', 'Một bộ đếm bắt đầu lại, và một thông điệp bí mật đọc được mà không cần khoá.'), build: nonceTwice },
        { id: 'patterns', label: L('Encrypted is not enough', 'Mã hoá thôi chưa đủ'), description: L('ECB shows which records are equal. CTR without a tag turns a refund of 100 into 900.', 'ECB cho thấy bản ghi nào giống nhau. CTR không có tag biến khoản hoàn 100 thành 900.'), build: patternsAndFlips },
      ],
    },
    'security.crypto-workshop.encrypt-a-column': { kind: 'lab', lab: columnLab },
    'security.crypto-workshop.some-signatures-fail': { kind: 'challenge', challenge: signatureMismatch },
  },
};
