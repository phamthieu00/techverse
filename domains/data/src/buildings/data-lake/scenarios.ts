import { L } from '@techverse/i18n';
import { traceBuilder, type StatePanel, type Trace, type TraceLink, type TraceNode } from '@techverse/lab-engine';
import { count, MICRO_BATCHES_PER_DAY, ROWS_PER_DAY, type Layout } from './lake';
import { scanTrace } from './layout-lab';

/**
 * Three scenarios. The first two run the cost model from `lake.ts` on the
 * same well-laid-out Parquet table, once with the filter on the partition
 * column and once on the raw timestamp. The third follows an Iceberg-style
 * snapshot commit while a reader queries the table.
 */

const GOOD_LAYOUT: Layout = { format: 'parquet', partitioning: 'dt', files: 'compacted' };

export function prunedScan(): Trace {
  return scanTrace('data-lake-pruned', L('Filter on the partition column', 'Lọc theo cột partition'), GOOD_LAYOUT, 'dt').trace;
}

export function unprunedScan(): Trace {
  return scanTrace('data-lake-unpruned', L('Filter on event_time instead of dt', 'Lọc theo event_time thay vì dt'), GOOD_LAYOUT, 'event_time').trace;
}

// --- Snapshot commit ----------------------------------------------------------------------

const DAY = '2026-03-14';
const OLD_SNAPSHOT = '41';
const NEW_SNAPSHOT = '42';
const OLD_METADATA = 's3://lake/events/metadata/00041-6f1c9a2e.metadata.json';
const NEW_METADATA = 's3://lake/events/metadata/00042-b83d07f4.metadata.json';
const COMPACTED = 4;

const NODES: TraceNode[] = [
  { id: 'reader', kind: 'client', label: L('Dashboard query', 'Query của dashboard'), caption: 'SELECT count(*) …', position: { x: 0, y: 0 } },
  { id: 'catalog', kind: 'database', label: L('Iceberg catalog', 'Iceberg catalog'), caption: L('lake.events → metadata pointer', 'lake.events → con trỏ metadata'), position: { x: 300, y: 0 } },
  { id: 's3', kind: 'storage', label: L('Object storage', 'Object storage'), caption: 's3://lake/events/', position: { x: 300, y: 240 } },
  { id: 'writer', kind: 'process', label: L('Compaction job', 'Job compaction'), caption: 'CALL system.rewrite_data_files', position: { x: 600, y: 120 } },
];

const LINKS: TraceLink[] = [
  { id: 'reader-catalog', a: 'reader', b: 'catalog', label: 'load table', logical: true },
  { id: 'reader-s3', a: 'reader', b: 's3', label: 'GET' },
  { id: 'writer-s3', a: 'writer', b: 's3', label: 'GET / PUT' },
  { id: 'writer-catalog', a: 'writer', b: 'catalog', label: 'commit', logical: true },
];

interface StorageState {
  current: string;
  referenced: number;
  present: number;
}

function storagePanel(state: StorageState, changed = false): StatePanel {
  return {
    id: 'storage',
    nodeId: 's3',
    title: L('Table state', 'Trạng thái bảng'),
    rows: [
      { label: L('current snapshot', 'snapshot hiện hành'), value: state.current, changed },
      { label: L(`data files in snapshot (dt=${DAY})`, `data file trong snapshot (dt=${DAY})`), value: String(state.referenced), changed },
      { label: L(`objects under data/dt=${DAY}/`, `object dưới data/dt=${DAY}/`), value: String(state.present), changed },
    ],
  };
}

function treePanel(snapshot: string, files: number): StatePanel {
  return {
    id: 'metadata-tree',
    nodeId: 'catalog',
    title: L('What a reader resolves', 'Những gì bên đọc lần theo'),
    columns: [L('level', 'cấp'), 'object'],
    rows: [
      [L('catalog pointer', 'con trỏ trong catalog'), snapshot === OLD_SNAPSHOT ? OLD_METADATA : NEW_METADATA],
      ['current-snapshot-id', snapshot],
      ['manifest list', `metadata/snap-${snapshot}-1-….avro`],
      [L('manifests', 'manifest'), L(`live entries for ${files} data files`, `mục còn hiệu lực cho ${files} data file`)],
      [L('data files', 'data file'), `${files} × data/dt=${DAY}/…parquet`],
    ],
  };
}

export function snapshotCommit(): Trace {
  const t = traceBuilder({ id: 'data-lake-snapshot', title: L('Compaction as a snapshot commit', 'Compaction dưới dạng một commit snapshot'), nodes: NODES, links: LINKS, lanes: ['reader', 'catalog', 's3', 'writer'] });
  let state: StorageState = { current: OLD_SNAPSHOT, referenced: MICRO_BATCHES_PER_DAY, present: MICRO_BATCHES_PER_DAY };

  t.phase({ en: `Read snapshot ${OLD_SNAPSHOT}`, vi: `Đọc snapshot ${OLD_SNAPSHOT}` });
  t.hop('reader', 'catalog', {
    duration: 15,
    title: L('Where is the table now?', 'Bảng hiện đang ở đâu?'),
    detail: L(
      'A table format keeps one mutable thing: a pointer in the catalog to the current metadata file. Everything else, metadata and data alike, is written once and never changed.',
      'Một table format chỉ giữ đúng một thứ có thể thay đổi: con trỏ trong catalog trỏ tới file metadata hiện hành. Mọi thứ còn lại, cả metadata lẫn dữ liệu, chỉ được ghi một lần và không bao giờ bị sửa.',
    ),
  });
  t.hop('catalog', 'reader', {
    duration: 15,
    title: { en: `metadata 00041 → snapshot ${OLD_SNAPSHOT}`, vi: `metadata 00041 → snapshot ${OLD_SNAPSHOT}` },
    detail: L(
      'The reader follows the pointer to the metadata file, takes its current snapshot, and from the manifest list and manifests gets an exact list of data files, each with its partition value, row count and column statistics. No LIST call is needed.',
      'Bên đọc đi theo con trỏ tới file metadata, lấy snapshot hiện hành, rồi từ manifest list và các manifest có được danh sách chính xác các data file, mỗi file kèm giá trị partition, số dòng và thống kê theo cột. Không cần lệnh LIST nào.',
    ),
    state: [treePanel(OLD_SNAPSHOT, MICRO_BATCHES_PER_DAY), storagePanel(state)],
  });
  t.hop('reader', 's3', {
    duration: 400,
    title: { en: `${count(ROWS_PER_DAY)} rows from 288 files`, vi: `${count(ROWS_PER_DAY)} dòng từ 288 file` },
    detail: L(
      'The query reads the 288 small files the streaming job wrote for 14 March. The answer is right; it is just slower than it needs to be.',
      'Query đọc 288 file nhỏ mà job streaming đã ghi cho ngày 14/3. Câu trả lời đúng; chỉ là chậm hơn mức cần thiết.',
    ),
  });

  t.phase(L('Rewrite', 'Ghi lại'));
  t.hop('writer', 'catalog', {
    duration: 15,
    title: { en: `Start from snapshot ${OLD_SNAPSHOT}`, vi: `Bắt đầu từ snapshot ${OLD_SNAPSHOT}` },
    detail: L(
      'The compaction job records which snapshot it started from. It will only be allowed to commit on top of that same snapshot.',
      'Job compaction ghi nhớ nó bắt đầu từ snapshot nào. Nó chỉ được phép commit chồng lên đúng snapshot ấy.',
    ),
  });
  state = { ...state, present: MICRO_BATCHES_PER_DAY + COMPACTED };
  t.hop('writer', 's3', {
    duration: 1800,
    title: L('Write 4 new data files', 'Ghi 4 data file mới'),
    detail: L(
      'It reads the 288 files and writes their rows into 4 files of about 256 MiB under new, unique names. Nothing points at those files yet, so to every reader they do not exist.',
      'Job đọc 288 file và ghi các dòng của chúng vào 4 file khoảng 256 MiB với tên mới, không trùng lặp. Chưa có gì trỏ tới các file đó, nên với mọi bên đọc chúng coi như chưa tồn tại.',
    ),
    state: [storagePanel(state, true)],
  });
  t.hop('reader', 's3', {
    duration: 400,
    status: 'success',
    title: { en: `Still ${count(ROWS_PER_DAY)} rows`, vi: `Vẫn ${count(ROWS_PER_DAY)} dòng` },
    detail: L(
      'A query that runs now still resolves snapshot 41 and reads exactly its 288 files. There are 292 objects under the prefix, but the reader never lists the prefix, so the 4 new files cannot be double-counted.',
      'Một query chạy vào lúc này vẫn lần theo snapshot 41 và đọc đúng 288 file của nó. Dưới prefix đang có 292 object, nhưng bên đọc không bao giờ list prefix, nên 4 file mới không thể bị đếm hai lần.',
    ),
    state: [storagePanel(state)],
  });
  t.hop('writer', 's3', {
    duration: 120,
    title: L('Write manifest and metadata 00042', 'Ghi manifest và metadata 00042'),
    detail: L(
      'The job writes a new manifest that removes the 288 files and adds the 4, a new manifest list, and a new metadata file describing snapshot 42. These are new objects too; nothing existing is touched.',
      'Job ghi một manifest mới loại 288 file và thêm 4 file, một manifest list mới, và một file metadata mới mô tả snapshot 42. Đây cũng đều là object mới; không có gì đang tồn tại bị đụng tới.',
    ),
  });
  t.hop('writer', 'catalog', {
    duration: 20,
    status: 'success',
    title: L('Commit: swap the pointer', 'Commit: tráo con trỏ'),
    detail: L(
      'The commit is one atomic compare-and-swap in the catalog: move the pointer from 00041 to 00042 only if it still points at 00041. Had another writer committed first, the swap would fail and the job would retry on top of the new snapshot. Had the job crashed before this step, the pointer would simply never move.',
      'Commit là một phép compare-and-swap nguyên tử trong catalog: chỉ chuyển con trỏ từ 00041 sang 00042 nếu nó vẫn đang trỏ vào 00041. Nếu một bên ghi khác đã commit trước, phép tráo sẽ thất bại và job thử lại trên snapshot mới. Nếu job sập trước bước này, con trỏ đơn giản là không bao giờ dịch chuyển.',
    ),
    state: [treePanel(NEW_SNAPSHOT, COMPACTED)],
  });
  state = { current: NEW_SNAPSHOT, referenced: COMPACTED, present: MICRO_BATCHES_PER_DAY + COMPACTED };

  t.phase({ en: `Read snapshot ${NEW_SNAPSHOT}`, vi: `Đọc snapshot ${NEW_SNAPSHOT}` });
  t.hop('reader', 'catalog', {
    duration: 15,
    title: { en: `metadata 00042 → snapshot ${NEW_SNAPSHOT}`, vi: `metadata 00042 → snapshot ${NEW_SNAPSHOT}` },
    detail: L('The next query sees the new pointer and resolves 4 data files.', 'Query kế tiếp thấy con trỏ mới và lần ra 4 data file.'),
    state: [treePanel(NEW_SNAPSHOT, COMPACTED), storagePanel(state, true)],
  });
  t.hop('reader', 's3', {
    duration: 120,
    status: 'success',
    title: { en: `${count(ROWS_PER_DAY)} rows from 4 files`, vi: `${count(ROWS_PER_DAY)} dòng từ 4 file` },
    detail: L(
      'Same rows, a fraction of the requests. Every reader saw either the 288 files or the 4, never a mixture and never both.',
      'Vẫn những dòng ấy, chỉ với một phần nhỏ số request. Mọi bên đọc chỉ thấy hoặc 288 file hoặc 4 file, không bao giờ thấy lẫn lộn hay thấy cả hai.',
    ),
  });
  t.local('s3', {
    duration: 10,
    title: L('The old files stay for time travel', 'File cũ được giữ lại để time travel'),
    detail: L(
      'The 288 old files are still in storage because snapshot 41 still references them: `SELECT … FOR VERSION AS OF 41` reads the table as it was. They are deleted only when `expire_snapshots` retires that snapshot.',
      '288 file cũ vẫn nằm trong storage vì snapshot 41 vẫn tham chiếu tới chúng: `SELECT … FOR VERSION AS OF 41` đọc bảng như nó từng là. Chúng chỉ bị xoá khi `expire_snapshots` cho snapshot đó nghỉ hưu.',
    ),
    state: [storagePanel(state)],
  });

  return t.build(
    {
      ok: true,
      code: 'committed',
      summary: L(
        'The compaction became visible in one atomic step. Readers before the commit saw snapshot 41 and its 288 files; readers after it saw snapshot 42 and its 4. The row count never changed.',
        'Lần compaction trở nên hữu hình chỉ trong một bước nguyên tử. Bên đọc trước commit thấy snapshot 41 với 288 file; bên đọc sau commit thấy snapshot 42 với 4 file. Số dòng không hề thay đổi.',
      ),
    },
    { rows: ROWS_PER_DAY, filesBefore: MICRO_BATCHES_PER_DAY, filesAfter: COMPACTED, objectsUnderPrefix: state.present },
  );
}
