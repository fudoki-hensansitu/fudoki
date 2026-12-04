"""議会の会議録の議員の発言を論点に束ね、論点と論点に振った区間を web の D1 に差分で書く（手元で人が流す。ADR 0059）。

    bun run --cwd apps/web assembly:topics -- --local --jurisdiction 131024 --init     # 全期間で束ね、名付けの材料と論点の下書きを書き出す
    bun run --cwd apps/web assembly:topics -- --local --jurisdiction 131024 --trend    # 傾向の材料を書き出す
    bun run --cwd apps/web assembly:topics -- --local --jurisdiction 131024 --fields   # 分野ごとの傾向の材料を書き出す
    bun run --cwd apps/web assembly:topics -- --local --jurisdiction 131024 --assign   # 論点と区間を web の D1 との差分だけ書く
    bun run --cwd apps/web assembly:topics -- --local --jurisdiction 131024 --grow     # 論点なしの区間だけで束ね、足す論点の下書きを書き出す

会議録は api の D1（fudoki-api の assembly_*、pipeline/assembly/ingest.py が書く）から読むだけで、書くのは web の本番の D1（fudoki-web の
assembly_topic*。表は migrations/0004_assembly_topics.sql）だけ。preview の D1 には seeds/preview.sql のダミーを入れ、ここからは書かない。
`--local` は両方とも手元の D1（miniflare）を使う。

流れ（設計は docs/prd/assembly-topics/dd.md の 2. と 8.）:
1. `--init` が束ね、閾値を `topics/<自治体コード>/settings.json`、論点の下書きを `topics/<自治体コード>/topics-<束ねた日>.json`
   （中心は `centroids-<束ねた日>.json`）に書き、名付けの材料（中心に近い区間）を `.cache/assembly-topics/<自治体コード>/naming-<束ねた日>.json` に出して止まる。
2. 手元の AI が下書きの name・short・summary・domain を埋める。手続きの束（開会・採決など）は name を「手続き」にして外す。
3. `--trend` が傾向の材料（年度ごとの割合・増減・流れ）を `.cache/assembly-topics/<自治体コード>/trend.json` に出し、
   手元の AI が `server/assembly/trends/<自治体コード>.json` を書く。
4. `--fields` が分野ごとの傾向の材料（分野ごとの論点の割合・増減と、増減の大きい論点の流れ）を `.cache/assembly-topics/<自治体コード>/fields.json` に出し、
   手元の AI が `server/assembly/fields/<自治体コード>.json` を書く。
5. `--assign` が下書きと傾向と分野ごとの傾向を検査し、論点と区間を web の D1 に差分で書く。会議録を足した後もこれだけを流す。

- 振り方は「論点を足した回」ごとに順に決める。最初の回の論点で振り、振れなかった区間だけを次の回の論点で振る。
  会議録を足しても論点を足しても、振れた区間の論点は変わらない。
- 区間のベクトルは `.cache/assembly-topics/vectors/` に区間の hash ごとに置き、同じ区間は埋め込み直さない。
- 区間の行には、web が api の D1 と JOIN せずに数字を出せるよう、開催日・議員の名前・直後の区側の発言の番号を写す。
- `ingest.py` と同時に流さない（会議録を読み直す途中で書き換わる）。
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import re
import sqlite3
import sys
import time
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import Iterable, Sequence

import numpy as np

from cf_d1 import D1, literal, pack

HERE = Path(__file__).resolve().parent
WEB = HERE.parents[1]
REPO = WEB.parents[1]
CACHE = WEB / '.cache/assembly-topics'
TOPICS_DIR = HERE / 'topics'
TRENDS_DIR = WEB / 'server/assembly/trends'
FIELDS_DIR = WEB / 'server/assembly/fields'
TRENDS_TS = WEB / 'server/assembly/topics.ts'
DOMAINS_TS = REPO / 'packages/fiscal/domains.ts'
# 会議録を読む api の D1（fudoki-api）と、論点を書く web の本番の D1（void.config.ts と同じ）。preview の D1 はダミー（seeds/preview.sql）
API_DATABASE_ID = 'b9b6f209-083e-45b3-a896-1014a17a15f9'
WEB_DATABASE_ID = '760c7476-6e46-4b44-b174-1bfdd1b4f957'
API_PERSIST_TO = REPO / 'apps/api/.cloudflare/state'
WEB_PERSIST_TO = WEB / '.cloudflare/state'
BATCH_INTERVAL_SECONDS = 2.0

TOPIC = 'assembly_topic'
CHUNK = 'assembly_topic_chunk'
MINUTES = 'assembly_topic_minutes'
# 区間の行の値（鍵 (会議, 順, 始め) のほか）。表は migrations/0004_assembly_topics.sql
CHUNK_VALUES = ('char_end', 'topic_id', 'score', 'held_on', 'member_name', 'answer_seq')
# 委員会の区側の印字を分けるのに使う本会議の役職は、直近2年の本会議から取る
ROLE_YEARS = 2

CHUNK_CHARS = 300      # 「。」で切った文をこの字数に届くまで足す
MIN_CHUNK_CHARS = 60   # これより短い残りは捨てる
PROCEDURE = '手続き'   # 名付けでこの名前にした束は論点にしない
MAX_TREND_ITEMS = 4    # 傾向の項目は向きごとにこの数まで
FLOW_MEETINGS = 5
FLOW_DROP = 0.3        # 流れは区間の類似度の下の3割の会議を外す（server/assembly/topics.ts の percent_rank と同じ）


# ---- 区間 ----

@dataclass(frozen=True)
class Chunk:
    meeting_id: str
    seq: int
    start: int   # UTF-16 の位置
    end: int
    text: str    # 埋め込む文（注記〔 〕と改行を外したもの）


def utf16_len(text: str) -> int:
    return len(text.encode('utf-16-le')) // 2


def chunks_of(body: str) -> list[tuple[int, int, str]]:
    """発言の本文を区間に切る。「。」で切った文を約300字まで足し、60字未満の残りは捨てる。
    位置は本文の UTF-16 の位置（JS の文字列の位置と同じ）。字数は注記と改行を外した文で数える。"""
    out: list[tuple[int, int, str]] = []
    sentences = [s for s in re.split(r'(?<=。)', body) if s]
    start = 0          # Python の位置
    buf_start = 0
    buf = ''
    for s in sentences:
        if not buf:
            buf_start = start
        buf += s
        start += len(s)
        if len(clean(buf)) >= CHUNK_CHARS:
            out.append((buf_start, start, clean(buf)))
            buf = ''
    if buf and len(clean(buf)) >= MIN_CHUNK_CHARS:
        out.append((buf_start, start, clean(buf)))
    return [(utf16_len(body[:a]), utf16_len(body[:b]), t) for a, b, t in out]


def clean(text: str) -> str:
    return re.sub(r'〔[^〕]*〕', '', text).replace('\n', '').strip()


# ---- 振る ----

@dataclass
class Generation:
    """1回に足した論点（中心は正規化したもの）。"""
    topic_ids: list[str]
    centroids: np.ndarray  # (論点の数, 次元)


def assign(vectors: np.ndarray, generations: Sequence[Generation], min_score: float, min_margin: float) -> list[tuple[str, float] | None]:
    """区間を論点に振る。足した回の順に、その回の論点の中で類似度の1位が min_score 以上かつ2位との差が min_margin 以上なら振る。
    振れなかった区間だけを次の回に回す。論点が1つだけの回は2位を0とみなす。"""
    result: list[tuple[str, float] | None] = [None] * len(vectors)
    left = np.arange(len(vectors))
    for g in generations:
        if not len(left) or not len(g.topic_ids):
            continue
        s = vectors[left] @ g.centroids.T
        order = np.argsort(-s, axis=1)
        best = s[np.arange(len(left)), order[:, 0]]
        second = s[np.arange(len(left)), order[:, 1]] if s.shape[1] > 1 else np.zeros(len(left))
        ok = (best >= min_score) & (best - second >= min_margin)
        for i, k, score in zip(left[ok], order[ok, 0], best[ok]):
            result[int(i)] = (g.topic_ids[int(k)], round(float(score), 4))
        left = left[~ok]
    return result


def diff_rows(old: dict[tuple, tuple], new: dict[tuple, tuple]) -> tuple[list[tuple], list[tuple]]:
    """D1 の行と求めた行を (会議, 順, 始め) で比べ、消す鍵と書く行（鍵＋値）を返す。値は (終わり, 論点, 類似度)。"""
    deletes = [k for k in old if k not in new]
    upserts = [(*k, *v) for k, v in new.items() if old.get(k) != v]
    return deletes, upserts


# ---- 年度と流れ ----

def fiscal_year_of(held_on: str) -> int:
    y, m = int(held_on[:4]), int(held_on[5:7])
    return y if m >= 4 else y - 1


def window_of(today: date) -> tuple[list[int], int]:
    """終わった直近3年度と今年度。"""
    current = fiscal_year_of(today.isoformat())
    return [current - 3, current - 2, current - 1], current


def shares_of(rows: Iterable[tuple[str, int]], window: tuple[list[int], int]) -> dict[str, dict[int, float]]:
    """(論点, 年度) の区間から、年度ごとの割合（論点の区間 ÷ その年度に論点へ振った区間）を求める。
    どの論点にも区間の無い年度は割合を持たない（増減にも使わない。server/assembly/domain.ts の statsOf と同じ）。"""
    years = [*window[0], window[1]]
    count: dict[str, dict[int, int]] = {}
    total = {y: 0 for y in years}
    for topic_id, year in rows:
        if year not in total:
            continue
        total[year] += 1
        count.setdefault(topic_id, {}).setdefault(year, 0)
        count[topic_id][year] += 1
    return {t: {y: c.get(y, 0) / total[y] for y in years if total[y]} for t, c in count.items()}


def growth_of(shares: dict[int, float], done: list[int]) -> float | None:
    present = [y for y in done if y in shares]
    return shares[present[-1]] - shares[present[0]] if len(present) >= 2 else None


def flow_meetings(best: dict[str, tuple[float, str]], n: int = FLOW_MEETINGS, drop: float = FLOW_DROP) -> list[str]:
    """会議ごとの一番高い類似度 (score, held_on) から、下の drop を外した会議を開催日の新しい順に n まで（percent_rank と同じ切り方）。"""
    scores = sorted(v[0] for v in best.values())
    m, top = len(scores), scores[-1] if scores else 0.0
    # percent_rank: 自分より低い会議の数 ÷ (会議の数 − 1)。同点は同じ順位。一番高い会議は同点でも残す
    rank = lambda score: sum(1 for x in scores if x < score) / (m - 1) if m > 1 else 0.0
    kept = [mid for mid, (score, _) in best.items() if score == top or rank(score) >= drop]
    return sorted(kept, key=lambda mid: (best[mid][1], mid), reverse=True)[:n]


# ---- ベクトル ----

class Vectors:
    """区間の hash ごとのベクトルの置き場（sqlite）。同じ区間は埋め込み直さない。"""

    def __init__(self, model: str):
        self.model_name = model
        path = CACHE / 'vectors' / f'{re.sub(r"[^A-Za-z0-9_.-]", "_", model)}.sqlite'
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path)
        self.db.execute('create table if not exists v (hash text primary key, vec blob not null)')
        self.model = None

    @staticmethod
    def key(text: str) -> str:
        return hashlib.sha256(text.encode()).hexdigest()[:20]

    def of(self, texts: list[str]) -> np.ndarray:
        keys = [self.key(t) for t in texts]
        found: dict[str, np.ndarray] = {}
        for i in range(0, len(keys), 500):
            part = keys[i:i + 500]
            q = f'select hash, vec from v where hash in ({",".join("?" * len(part))})'
            for h, blob in self.db.execute(q, part):
                found[h] = np.frombuffer(blob, dtype=np.float32)
        missing = sorted({k: t for k, t in zip(keys, texts) if k not in found}.items())
        if missing:
            print(f'  埋め込む区間 {len(missing)}（置き場にあるもの {len(found)}）', flush=True)
            if self.model is None:
                from sentence_transformers import SentenceTransformer
                self.model = SentenceTransformer(self.model_name, device='cpu')
            for i in range(0, len(missing), 512):
                part = missing[i:i + 512]
                # ruri-v3 は用途の前置きを付ける。束ねるのは「トピック: 」
                vecs = self.model.encode(['トピック: ' + t for _, t in part], batch_size=32, normalize_embeddings=True, convert_to_numpy=True)
                self.db.executemany('insert or replace into v values (?, ?)', [(k, v.astype(np.float32).tobytes()) for (k, _), v in zip(part, vecs)])
                self.db.commit()
                for (k, _), v in zip(part, vecs):
                    found[k] = v.astype(np.float32)
                print(f'    {min(i + 512, len(missing))}/{len(missing)}', flush=True)
        return np.stack([found[k] for k in keys]) if keys else np.zeros((0, 0), dtype=np.float32)


def encode_vector(v: np.ndarray) -> str:
    return base64.b64encode(np.asarray(v, dtype=np.float32).tobytes()).decode()


def decode_vector(s: str) -> np.ndarray:
    return np.frombuffer(base64.b64decode(s), dtype=np.float32)


def normalize(m: np.ndarray) -> np.ndarray:
    return m / np.linalg.norm(m, axis=-1, keepdims=True)


# ---- 束ねる ----

def cluster(vectors: np.ndarray, settings: dict) -> np.ndarray:
    """UMAP 5次元＋HDBSCAN。返すのは束の番号（-1 は束に入らない）。"""
    import umap
    from sklearn.cluster import HDBSCAN
    c = settings['cluster']
    z = umap.UMAP(n_components=c['umap_components'], n_neighbors=c['umap_neighbors'], min_dist=0.0, metric='cosine',
                  random_state=c['seed']).fit_transform(vectors)
    return HDBSCAN(min_cluster_size=c['min_cluster_size'], min_samples=c['min_samples'],
                   cluster_selection_method=c.get('selection', 'eom')).fit_predict(z)


def centroids_of(vectors: np.ndarray, labels: np.ndarray) -> list[tuple[np.ndarray, np.ndarray]]:
    """束ごとの中心と、その束の区間の番号。大きい束から。"""
    out = []
    for k in range(int(labels.max()) + 1 if len(labels) else 0):
        idx = np.where(labels == k)[0]
        if len(idx):
            out.append((normalize(vectors[idx].mean(0)), idx))
    return sorted(out, key=lambda c: -len(c[1]))


# ---- 置き場（Git） ----

def settings_path(code: str) -> Path:
    return TOPICS_DIR / code / 'settings.json'


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding='utf-8'))


def write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def generation_files(code: str) -> list[tuple[Path, Path]]:
    """論点を足した回ごとの (名付けの JSON, 中心の JSON)。束ねた日の順。"""
    files = sorted((TOPICS_DIR / code).glob('topics-*.json'))
    return [(f, f.with_name(f.name.replace('topics-', 'centroids-'))) for f in files]


def domain_ids() -> set[str]:
    return set(re.findall(r"\['(\w+)', '\d\d'", DOMAINS_TS.read_text(encoding='utf-8')))


class Invalid(Exception):
    pass


def load_topics(code: str, require_names: bool) -> tuple[list[dict], list[Generation]]:
    """名付けの JSON を読み、論点（手続きを除く）と、足した回ごとの中心を返す。手続きの束も振り分けには使い、振れた区間は捨てる
    （外さないと、手続きの区間が近い論点に紛れる）。"""
    domains = domain_ids()
    topics: list[dict] = []
    generations: list[Generation] = []
    seen: set[str] = set()
    for names_file, centroid_file in generation_files(code):
        names = read_json(names_file)['topics']
        centroids = read_json(centroid_file)
        ids = []
        for t in names:
            tid = t['topic_id']
            if tid in seen or not tid.startswith(f'{code}:t'):
                raise Invalid(f'{names_file.name}: topic_id が重なるか形が違う: {tid}')
            seen.add(tid)
            ids.append(tid)
            if tid not in centroids:
                raise Invalid(f'{centroid_file.name}: {tid} の中心が無い')
            if t.get('name') == PROCEDURE:
                continue
            if require_names:
                for k in ('name', 'short', 'summary', 'domain'):
                    if not str(t.get(k) or '').strip():
                        raise Invalid(f'{names_file.name}: {tid} の {k} が空。手元の AI が埋める（手続きの束は name を「{PROCEDURE}」に）')
                if t['domain'] not in domains:
                    raise Invalid(f'{names_file.name}: {tid} の分野 {t["domain"]} が DOMAIN_FRAMES に無い（{sorted(domains)}）')
            topics.append({**t, 'centroid': centroids[tid]})
        if extra := set(centroids) - set(ids):
            # 名付けの JSON から論点を消すと、その区間が他の論点に振り直される。外すときは name を「手続き」にする
            raise Invalid(f'{names_file.name}: 中心にある {sorted(extra)} が名付けに無い。外すなら name を「{PROCEDURE}」にする')
        generations.append(Generation(ids, normalize(np.stack([decode_vector(centroids[i]) for i in ids]))))
    return topics, generations


def check_trend(code: str, topic_ids: set[str]) -> dict:
    """傾向の JSON を検査する。傾向の無い自治体の論点は D1 に書かない（11-30 yuito「傾向は絶対持つ」）。"""
    path = TRENDS_DIR / f'{code}.json'
    if not path.exists():
        raise Invalid(f'{path.relative_to(REPO)} が無い。--trend で材料を出し、手元の AI が傾向を書いてから流す')
    trend = read_json(path)
    if f"'./trends/{code}.json'" not in TRENDS_TS.read_text(encoding='utf-8'):
        raise Invalid(f'{TRENDS_TS.relative_to(REPO)} が trends/{code}.json を import していない。import と TRENDS の並びに足す')
    for k in ('jurisdiction_code', 'written_on', 'lead', 'items'):
        if k not in trend:
            raise Invalid(f'{path.name}: {k} が無い')
    if trend['jurisdiction_code'] != code:
        raise Invalid(f'{path.name}: jurisdiction_code が {code} でない')
    per: dict[str, int] = {}
    seen: set[str] = set()
    for item in trend['items']:
        if item.get('direction') not in ('rising', 'settling'):
            raise Invalid(f'{path.name}: direction は rising か settling: {item}')
        if item.get('topic_id') not in topic_ids:
            raise Invalid(f'{path.name}: 論点に無い topic_id を指している: {item.get("topic_id")}')
        # 項目の見立ての文は論点のパネルに出すので、1つの論点を指す項目は1つまで
        if item['topic_id'] in seen:
            raise Invalid(f'{path.name}: 同じ論点を2つ以上の項目が指している: {item["topic_id"]}')
        seen.add(item['topic_id'])
        if not str(item.get('title') or '').strip() or not str(item.get('body') or '').strip():
            raise Invalid(f'{path.name}: title・body が空: {item.get("topic_id")}')
        per[item['direction']] = per.get(item['direction'], 0) + 1
    if any(n > MAX_TREND_ITEMS for n in per.values()):
        raise Invalid(f'{path.name}: 項目は向きごとに {MAX_TREND_ITEMS} つまで（{per}）')
    return trend


# ---- D1 ----

@dataclass
class Speech:
    meeting_id: str
    seq: int
    kind: str
    member_name: str | None
    label: str
    body: str


@dataclass
class MeetingInfo:
    meeting_id: str
    held_on: str
    body_name: str
    kind: str


def read_minutes(d1: D1, code: str) -> tuple[dict[str, MeetingInfo], list[Speech]]:
    """会議録を api の D1 から読む（読むだけ）。"""
    rows = d1.batch([{'sql': f'select "meeting_id", "held_on", "body_name", "kind" from "assembly_meeting" where "jurisdiction_code" = {literal(code)} order by "meeting_id"'}])
    meetings = {r[0]: MeetingInfo(*r) for r in rows[0]['results']['rows']}
    speeches: list[Speech] = []
    ids = list(meetings)
    for i in range(0, len(ids), 40):  # cf d1 raw の出力を大きくしすぎないよう、会議40ずつ読む
        part = ', '.join(literal(m) for m in ids[i:i + 40])
        r = d1.batch([{'sql': f'select "meeting_id", "seq", "speaker_kind", "member_name", "speaker_label", "body" from "assembly_speech" where "meeting_id" in ({part}) order by "meeting_id", "seq"'}])
        speeches += [Speech(*row) for row in r[0]['results']['rows']]
    return meetings, speeches


def member_chunks(speeches: list[Speech]) -> list[Chunk]:
    return [Chunk(s.meeting_id, s.seq, a, b, t) for s in speeches if s.kind == 'member' for a, b, t in chunks_of(s.body)]


def role_of(plenary_label: str) -> str | None:
    """本会議の区側の印字「役職（姓名君）」から役職を取る。"""
    m = re.match(r'^(.+?)[（(].+[）)]$', plenary_label)
    return m.group(1).strip() if m else None


def minutes_row(meetings: dict[str, MeetingInfo], speeches: list[Speech], today: date) -> tuple[str, str]:
    """議会の会議録の範囲の行の値 (取り込んだ最初の会議の日, 直近2年の本会議の区側の役職の JSON)。"""
    since = date(today.year - ROLE_YEARS, today.month, min(today.day, 28)).isoformat()
    plenary = {m.meeting_id for m in meetings.values() if m.kind == 'plenary' and m.held_on >= since}
    roles = sorted({r for s in speeches if s.kind == 'official' and s.meeting_id in plenary if (r := role_of(s.label))})
    return min(m.held_on for m in meetings.values()), json.dumps(roles, ensure_ascii=False)


def chunk_rows(meetings: dict[str, MeetingInfo], speeches: list[Speech], assigned: Iterable[tuple[str, int, int, int, str, float]]) -> dict[tuple, tuple]:
    """論点に振った区間 (会議, 順, 始め, 終わり, 論点, 類似度) に、開催日・議員の名前・直後の区側の発言の番号を写した行。鍵は (会議, 順, 始め)。"""
    by_key = {(s.meeting_id, s.seq): s for s in speeches}
    out = {}
    for meeting_id, seq, start, end, topic_id, score in assigned:
        speech = by_key.get((meeting_id, seq))
        if speech is None:
            raise Invalid(f'区間の発言が会議録に無い: {meeting_id} {seq}')
        official = next_official(by_key, meeting_id, seq)
        out[(meeting_id, seq, start)] = (end, topic_id, round(float(score), 4), meetings[meeting_id].held_on, speech.member_name, official.seq if official else None)
    return out


def read_rows(d1: D1, code: str) -> tuple[dict[str, tuple], dict[tuple, tuple], tuple | None]:
    """web の D1 にある論点・区間・会議録の範囲の行。"""
    r = d1.batch([
        {'sql': f'select "topic_id", "name", "short", "summary", "domain", "centroid" from "{TOPIC}" where "jurisdiction_code" = {literal(code)}'},
        {'sql': f'select "meeting_id", "seq", "char_start", {", ".join(chr(34) + c + chr(34) for c in CHUNK_VALUES)} from "{CHUNK}" where "topic_id" like {literal(code + ":%")}'},
        {'sql': f'select "started_on", "official_roles" from "{MINUTES}" where "jurisdiction_code" = {literal(code)}'},
    ])
    topics = {row[0]: tuple(row[1:]) for row in r[0]['results']['rows']}
    chunks = {(row[0], row[1], row[2]): (row[3], row[4], round(float(row[5]), 4), *row[6:]) for row in r[1]['results']['rows']}
    minutes = r[2]['results']['rows']
    return topics, chunks, tuple(minutes[0]) if minutes else None


def write(d1: D1, statements: list[str]) -> None:
    for batch in pack(iter(statements)):
        d1.batch(batch)
        if not d1.local:
            time.sleep(BATCH_INTERVAL_SECONDS)


# ---- 段 ----

def assigned_chunks(d1: D1, code: str, require_names: bool) -> tuple[dict[str, MeetingInfo], list[Speech], list[Chunk], list[tuple[str, float] | None], list[dict]]:
    settings = read_json(settings_path(code))
    topics, generations = load_topics(code, require_names)
    meetings, speeches = read_minutes(d1, code)
    chunks = member_chunks(speeches)
    vectors = Vectors(settings['model']).of([c.text for c in chunks])
    result = assign(vectors, generations, settings['min_score'], settings['min_margin'])
    keep = {t['topic_id'] for t in topics}
    result = [r if r and r[0] in keep else None for r in result]
    return meetings, speeches, chunks, result, topics


def init(d1: D1, code: str, redo: bool) -> None:
    if settings_path(code).exists() and not redo:
        raise Invalid(f'{settings_path(code).relative_to(REPO)} がある。束ね直すと論点の ID が振り直されるので、yuito の合意を取って --redo を付ける')
    settings = {
        'model': 'cl-nagoya/ruri-v3-130m',
        'clustered_on': date.today().isoformat(),
        'cluster': {'umap_components': 5, 'umap_neighbors': 15, 'min_cluster_size': 25, 'min_samples': 10, 'seed': 42},
        'min_margin': 0.015,
        'score_quantile': 0.4,
    }
    _, speeches = read_minutes(d1, code)
    chunks = member_chunks(speeches)
    print(f'議員の区間 {len(chunks)}', flush=True)
    vectors = Vectors(settings['model']).of([c.text for c in chunks])
    # 束の最小の大きさは区間の数に合わせる（大きな議会で細かい束が数百に割れないように）。試作の中央区（約1.5万区間）で25、小さな村議会（数百区間）は10
    settings['cluster']['min_cluster_size'] = max(10, round(len(chunks) / 600))
    labels = cluster(vectors, settings)
    if labels.max() >= 0 and np.bincount(labels[labels >= 0]).max() > 0.3 * len(chunks):
        # 一つの議題の多い小さな議会では、大きな束一つに呑まれる。葉の束で切り直す（神津島村で束3→30前後）
        settings['cluster']['selection'] = 'leaf'
        labels = cluster(vectors, settings)
    found = centroids_of(vectors, labels)
    best = np.max(vectors @ np.stack([c for c, _ in found]).T, axis=1)
    # 類似度の下限は、全部の議員の区間の1位の類似度の下から4割の値（上位6割を振る、試作の値）
    settings['min_score'] = round(float(np.quantile(best, settings['score_quantile'])), 4)
    for old in (TOPICS_DIR / code).glob('*-*.json') if redo else []:
        old.unlink()
    emit_generation(code, chunks, vectors, found, start=1)
    write_json(settings_path(code), settings)
    print(f'束 {len(found)}、束に入らない区間 {float((labels < 0).mean()):.0%}。類似度の下限 {settings["min_score"]}', flush=True)


def emit_generation(code: str, chunks: list[Chunk], vectors: np.ndarray, found: list[tuple[np.ndarray, np.ndarray]], start: int) -> None:
    day = date.today().isoformat()
    # 同じ日に2回足すと前の回を上書きし、その回の論点の区間が消える。書く前に今日の回の置き場が空いているかを見る
    taken = [f.name for f in (TOPICS_DIR / code / f'topics-{day}.json', TOPICS_DIR / code / f'centroids-{day}.json') if f.exists()]
    if taken:
        raise Invalid(f'{code}: 今日の回（{"・".join(taken)}）がもうある。足すのは翌日にする')
    names, centroids, material = [], {}, []
    for n, (center, idx) in enumerate(found, start):
        tid = f'{code}:t{n:03d}'
        names.append({'topic_id': tid, 'name': '', 'short': '', 'summary': '', 'domain': ''})
        centroids[tid] = encode_vector(center)
        near = idx[np.argsort(-(vectors[idx] @ center))[:10]]
        material.append({'topic_id': tid, 'chunks': int(len(idx)), 'near': [chunks[int(i)].text for i in near]})
    write_json(TOPICS_DIR / code / f'topics-{day}.json', {'clustered_on': day, 'topics': names})
    write_json(TOPICS_DIR / code / f'centroids-{day}.json', centroids)
    write_json(CACHE / code / f'naming-{day}.json', {
        'how': '束ごとに中心に近い区間を10本並べた。topics-<日>.json の name（論点の名前）・short（短い名前）・summary（2〜3文の要約）・'
               f'domain（{sorted(domain_ids())} のどれか）を埋める。開会・採決・休憩などの手続きの束は name を「{PROCEDURE}」にする',
        'topics': material,
    })
    print(f'名付けの材料: {(CACHE / code / f"naming-{day}.json").relative_to(REPO)}', flush=True)
    print(f'論点の下書き: {(TOPICS_DIR / code / f"topics-{day}.json").relative_to(REPO)}', flush=True)


def grow(d1: D1, code: str) -> None:
    _, generations = load_topics(code, require_names=True)
    if not generations:
        raise Invalid('論点がまだ無い。先に --init を流す')
    settings = read_json(settings_path(code))
    _, speeches = read_minutes(d1, code)
    chunks = member_chunks(speeches)
    # 手続きの束に振れた区間は束ねに入れない（束ねても手続きの束に戻るだけ）
    raw = assign(Vectors(settings['model']).of([c.text for c in chunks]), generations, settings['min_score'], settings['min_margin'])
    left = [i for i, r in enumerate(raw) if r is None]
    print(f'論点なしの区間 {len(left)} / {len(chunks)}', flush=True)
    vectors = Vectors(settings['model']).of([chunks[i].text for i in left])
    labels = cluster(vectors, settings)
    found = centroids_of(vectors, labels)
    if not found:
        print('新しい束は出なかった')
        return
    last = max(int(t.split(':t')[1]) for g in generations for t in g.topic_ids)
    emit_generation(code, [chunks[i] for i in left], vectors, found, start=last + 1)
    print(f'足す束 {len(found)}。名付けてから --trend・--assign を流す', flush=True)


FIELD_ORDER = ('bosai', 'fukushi', 'kyoiku', 'iryo', 'kurashi', 'sangyo', 'kankyo', 'bunka', 'gyosei', 'boei', 'other')
MAX_FIELD_TREND = 90
FIELD_FLOWS = 2        # 分野ごとに、割合の増減の上位・下位からこの数ずつ流れを付ける


def check_fields(code: str, topics: list[dict]) -> dict:
    """分野ごとの傾向の JSON を検査する。見立てを書けた分野だけを、頁の並び（packages/fiscal/domains.ts）で1つずつ持つ
    （12-04 yuito「category ごとに」「事実が知りたいんじゃなくてトレンド」）。"""
    path = FIELDS_DIR / f'{code}.json'
    if not path.exists():
        raise Invalid(f'{path.relative_to(REPO)} が無い。--fields で材料を出し、手元の AI が分野ごとの傾向を書いてから流す')
    fields = read_json(path)
    if f"'./fields/{code}.json'" not in TRENDS_TS.read_text(encoding='utf-8'):
        raise Invalid(f'{TRENDS_TS.relative_to(REPO)} が fields/{code}.json を import していない。import と FIELDS の並びに足す')
    for k in ('jurisdiction_code', 'written_on', 'fields'):
        if k not in fields:
            raise Invalid(f'{path.name}: {k} が無い')
    if fields['jurisdiction_code'] != code:
        raise Invalid(f'{path.name}: jurisdiction_code が {code} でない')
    have = [d for d in FIELD_ORDER if any(t['domain'] == d for t in topics)]
    got = [f.get('domain') for f in fields['fields']]
    if got != [d for d in have if d in got]:
        raise Invalid(f'{path.name}: fields は論点のある分野を頁の並びで1つずつまで持つ（論点のある分野 {have}、ある {got}）')
    for f in fields['fields']:
        if not 0 < len(str(f.get('trend') or '').strip()) <= MAX_FIELD_TREND:
            raise Invalid(f'{path.name}: {f["domain"]} の trend は {MAX_FIELD_TREND} 字まで')
    return fields


def topic_stats(d1: D1, code: str) -> tuple[dict, list[dict], dict[str, list[dict]]]:
    """論点ごとの年度の割合と、終わった年度の増減（傾向と分野ごとの傾向の材料）。"""
    meetings, speeches, chunks, result, topics = assigned_chunks(d1, code, require_names=True)
    done, current = window_of(date.today())
    rows = [(r[0], fiscal_year_of(meetings[c.meeting_id].held_on)) for c, r in zip(chunks, result) if r]
    shares = shares_of(rows, (done, current))
    # 取り込みが年度の途中から始まる年度は途中の年度として増減に使わない（server/assembly/domain.ts の途中の年度と同じ）
    started = min((m.held_on for m in meetings.values()), default=None)
    done = [y for y in done if not started or started <= f'{y}-04-30']
    by_topic = {t['topic_id']: t for t in topics}
    stats = []
    for tid, s in shares.items():
        g = growth_of(s, done)
        stats.append({'topic_id': tid, 'name': by_topic[tid]['name'], 'summary': by_topic[tid]['summary'], 'domain': by_topic[tid]['domain'],
                      'shares': {str(y): round(v, 4) for y, v in s.items()}, 'growth': None if g is None else round(g, 4)})
    return {'done': done, 'current': current}, stats, flows_of(meetings, speeches, chunks, result)


def fields_material(d1: D1, code: str) -> None:
    window, stats, flows = topic_stats(d1, code)
    fields = []
    for d in FIELD_ORDER:
        mine = [s for s in stats if s['domain'] == d]
        if not mine:
            continue
        ranked = sorted([s for s in mine if s['growth'] is not None], key=lambda s: -s['growth'])
        moving = {s['topic_id'] for s in ranked[:FIELD_FLOWS] + ranked[-FIELD_FLOWS:]}
        fields.append({'domain': d, 'topics': [{k: v for k, v in s.items() if k != 'domain'} | ({'flow': flows.get(s['topic_id'], [])} if s['topic_id'] in moving else {})
                                               for s in sorted(mine, key=lambda s: -(s['growth'] or 0))]})
    out = {
        'how': '分野ごとの論点の年度の割合と増減、増減の大きい論点の流れ（議員の区間と直後の区側の発言）。'
               f'apps/web/server/assembly/fields/{code}.json の fields に、分野を {"・".join(FIELD_ORDER)} の順に、domain と trend（{MAX_FIELD_TREND}字まで、60字ほど）を書く。'
               'trend はその分野で関心が集まっていること・落ち着いてきたことの考察で、事実の要約でなく「〜と考えられます」の調子。'
               '傾向（trends/<自治体コード>.json）と食い違わないようにし、増減や流れから理由が読めない分野は書かない',
        'window': window,
        'fields': fields,
    }
    write_json(CACHE / code / 'fields.json', out)
    print(f'分野ごとの傾向の材料: {(CACHE / code / "fields.json").relative_to(REPO)}（分野 {len(fields)}）', flush=True)


def trend_material(d1: D1, code: str) -> None:
    window, stats, flows = topic_stats(d1, code)
    ranked = sorted([s for s in stats if s['growth'] is not None], key=lambda s: -s['growth'])
    pick = ranked[:8] + ranked[-8:]
    out = {
        'how': '終わった年度の割合の増減の上位・下位の論点と、その流れ（議員の区間と直後の区側の発言）。'
               f'apps/web/server/assembly/trends/{code}.json に lead（全体の見立て）と items（direction は rising か settling、topic_id・title・body）を'
               f'向きごとに{MAX_TREND_ITEMS}つまで書く。事実の言い直しでなく考察で、「〜と考えられます」の調子。理由が流れから読めない論点は項目にしない',
        'window': window,
        'topics': [{k: v for k, v in s.items() if k != 'domain'} | {'flow': flows.get(s['topic_id'], [])} for s in pick],
    }
    write_json(CACHE / code / 'trend.json', out)
    print(f'傾向の材料: {(CACHE / code / "trend.json").relative_to(REPO)}（論点 {len(pick)}）', flush=True)


def flows_of(meetings: dict[str, MeetingInfo], speeches: list[Speech], chunks: list[Chunk], result: list) -> dict[str, list[dict]]:
    """論点ごとの議会での流れ（server/assembly/topics.ts の流れと同じ選び方）。"""
    by_key = {(s.meeting_id, s.seq): s for s in speeches}
    best: dict[str, dict[str, tuple[float, Chunk]]] = {}
    for c, r in zip(chunks, result):
        if not r:
            continue
        cur = best.setdefault(r[0], {}).get(c.meeting_id)
        if not cur or r[1] > cur[0]:
            best[r[0]][c.meeting_id] = (r[1], c)
    out: dict[str, list[dict]] = {}
    for tid, per in best.items():
        picked = flow_meetings({m: (v[0], meetings[m].held_on) for m, v in per.items()})
        items = []
        for mid in picked:
            c = per[mid][1]
            official = next_official(by_key, mid, c.seq)
            items.append({'held_on': meetings[mid].held_on, 'body_name': meetings[mid].body_name, 'member': c.text,
                          'official': official.body[:300] if official else None})
        out[tid] = items
    return out


def next_official(by_key: dict[tuple, Speech], meeting_id: str, seq: int) -> Speech | None:
    """議員の発言の直後の区側の発言。進行は飛ばし、先に議員が話したら無し。"""
    n = seq + 1
    while (s := by_key.get((meeting_id, n))):
        if s.kind == 'official':
            return s
        if s.kind == 'member':
            return None
        n += 1
    return None


def statements_for(code: str, topics: list[dict], chunks: dict[tuple, tuple], minutes: tuple[str, str] | None,
                   old: tuple[dict[str, tuple], dict[tuple, tuple], tuple | None]) -> tuple[list[str], int, int, int]:
    """web の D1 の今の行との差分を書く文。(文, 論点の文の数, 消す区間, 書く区間)"""
    old_topics, old_chunks, old_minutes = old
    statements: list[str] = []
    for t in topics:
        values = (t['name'], t['short'], t['summary'], t['domain'], t['centroid'])
        if old_topics.get(t['topic_id']) != values:
            cols = {'jurisdiction_code': code, 'topic_id': t['topic_id'], 'name': t['name'], 'short': t['short'],
                    'summary': t['summary'], 'domain': t['domain'], 'centroid': t['centroid']}
            statements.append(f'insert or replace into "{TOPIC}" ({", ".join(chr(34) + k + chr(34) for k in cols)}) values ({", ".join(literal(v) for v in cols.values())})')
    n_topics = len(statements)
    if minutes and minutes != old_minutes:
        statements.append(f'insert or replace into "{MINUTES}" ("jurisdiction_code", "started_on", "official_roles") values ({literal(code)}, {literal(minutes[0])}, {literal(minutes[1])})')
    deletes, upserts = diff_rows(old_chunks, chunks)
    for meeting_id, seq, start in deletes:
        statements.append(f'delete from "{CHUNK}" where "meeting_id" = {literal(meeting_id)} and "seq" = {seq} and "char_start" = {start}')
    columns = ', '.join(f'"{c}"' for c in ('meeting_id', 'seq', 'char_start', *CHUNK_VALUES))
    for row in upserts:
        statements.append(f'insert or replace into "{CHUNK}" ({columns}) values ({", ".join(literal(v) for v in row)})')
    return statements, n_topics, len(deletes), len(upserts)


def assign_and_write(api: D1, webs: list[D1], code: str, dry_run: bool) -> None:
    meetings, speeches, chunks, result, topics = assigned_chunks(api, code, require_names=True)
    assigned = [(c.meeting_id, c.seq, c.start, c.end, r[0], r[1]) for c, r in zip(chunks, result) if r]
    print(f'議員の区間 {len(chunks)} のうち論点に振れた {len(assigned)}', flush=True)
    check_trend(code, {t['topic_id'] for t in topics})
    check_fields(code, topics)
    if unknown := {row[4] for row in assigned} - {t['topic_id'] for t in topics}:
        raise Invalid(f'区間の論点が名付けに無い: {sorted(unknown)[:5]}')
    rows = chunk_rows(meetings, speeches, assigned)
    minutes = minutes_row(meetings, speeches, date.today()) if meetings else None
    for web in webs:
        old = read_rows(web, code)
        statements, n_topics, n_deletes, n_upserts = statements_for(code, topics, rows, minutes, old)
        gone = sorted(set(old[0]) - {t['topic_id'] for t in topics})
        print(f'{web.name}: 論点 {len(topics)}（書く {n_topics}、D1 にだけあるもの {gone or "なし"}）。区間の行は消す {n_deletes}・書く {n_upserts}', flush=True)
        if dry_run or not statements:
            print('  書かない' if dry_run else '  差分なし。何も書かない', flush=True)
            continue
        write(web, statements)
        print(f'  書いた: {len(statements)} 文 / cf {web.calls} 回', flush=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--local', action='store_true', help='手元の D1（miniflare）を読み書きする。付けなければ api の本番の D1 を読み、web の本番の D1 に書く')
    parser.add_argument('--api-persist-to', type=Path, default=API_PERSIST_TO, help='--local の api の D1 の状態の置き場')
    parser.add_argument('--web-persist-to', type=Path, default=WEB_PERSIST_TO, help='--local の web の D1 の状態の置き場')
    parser.add_argument('--jurisdiction', required=True, help='自治体コード（131024 中央区など）')
    step = parser.add_mutually_exclusive_group(required=True)
    step.add_argument('--init', action='store_true', help='全期間の議員の区間で束ね、論点の下書きと名付けの材料を書き出す')
    step.add_argument('--grow', action='store_true', help='論点なしの区間だけで束ね、足す論点の下書きを書き出す')
    step.add_argument('--trend', action='store_true', help='傾向の材料を書き出す')
    step.add_argument('--fields', action='store_true', help='分野ごとの傾向の材料を書き出す')
    step.add_argument('--assign', action='store_true', help='論点と区間を web の D1 に差分で書く')
    parser.add_argument('--redo', action='store_true', help='--init をやり直す（論点の ID が振り直される）')
    parser.add_argument('--dry-run', action='store_true', help='--assign で書く数だけ出す')
    args = parser.parse_args()
    if args.local:
        api = D1(API_DATABASE_ID, local=True, persist_to=args.api_persist_to, name='api（手元）')
        webs = [D1(WEB_DATABASE_ID, local=True, persist_to=args.web_persist_to, name='web（手元）')]
    else:
        api = D1(API_DATABASE_ID, name='fudoki-api')
        webs = [D1(WEB_DATABASE_ID, name='fudoki-web')]
    try:
        if args.init:
            init(api, args.jurisdiction, args.redo)
        elif args.grow:
            grow(api, args.jurisdiction)
        elif args.trend:
            trend_material(api, args.jurisdiction)
        elif args.fields:
            fields_material(api, args.jurisdiction)
        else:
            assign_and_write(api, webs, args.jurisdiction, args.dry_run)
    except Invalid as error:
        print(f'止めた: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
