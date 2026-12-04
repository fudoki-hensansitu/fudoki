"""区側（official）の話し手の印字を、役職と名前に分ける。

印字の形は議会ごとに違うので、形ごとに名前の付いたルールを持ち、議会ごとに本会議と委員会で使うルールを宣言する
（会議録のシステムの module の一覧。予算書の取り込みが出典ごとに書式を宣言するのと同じ）。
宣言したどのルールにも当たらない印字が出たら、取り込みを止める（黙って分けないままにしない）。

ルール（9議会の会議録で確かめた形、2026-12-04）:
- `role_paren_name` 役職（名前）: 「区長（山本泰人君）」「区長（岸本聡子）」「副区長（渡辺）」「福祉課長（保育園園長兼務）（田島孝二君）」
- `name_space_role` 名前　役職: 世田谷「◎山戸　保健福祉政策部長」。会議録の印字が名前と役職を全角の空白で分ける
- `name_role` 名前役職: 「青木財政課長」「荒牧広志副区長」「川島都市計画課長（参事）」。印字に境目が無いので、
  その議会の役職の一覧（下）で末尾が合う一番長い役職を役職にし、残りを名前にする
- `role_only` 役職だけ: 杉並・葛飾の委員会「都市整備部長」「（財政課長）」。名前は持たない（葛飾の「（小林副区長）」だけは姓を分ける）。
  役職で終わらない印字（「廣瀬」）は分けずに止める

`name_role` の役職の一覧は、その議会の会議録が境目を印字しているところから集める。推定はしない。
1. 境目のあるルール（`role_paren_name`・`name_space_role`・`role_only`）で分けた役職（D1 に入れ済みの分と、今回の分）
2. 会議の冒頭の出席説明員の欄で、役職と名前が空白で分かれている行の役職（中央区の本会議「区長　山本　泰人君」）。
   欄が名前ごと並ぶ議会（豊島）は `Speakers.head` を偽にして使わない
3. 議会ごとに宣言した役職（`Speakers.roles`）。印字のどこにも境目が無い役職は、ここに足して止まった取り込みを通す

葛飾は印字の全体を括弧で囲む（「（青木克德区長）」「（区長）」）ので、括弧を外してからルールに当てる。
"""
from __future__ import annotations

import itertools
import re
from dataclasses import dataclass
from typing import Callable, Iterable

RULES = ('role_paren_name', 'name_space_role', 'name_role', 'role_only')

# 括弧の中が名前でなく役職の続き（「都市計画課長（参事）」「総務課長（兼務）」）
ROLE_NOTE = re.compile(r'(参事|兼務|心得|事務取扱|取扱|代理|担当|事務代理)$')
# 出席説明員の欄の役職の語尾。これで終わる2字以上の語を役職として拾う
ROLE_TAIL = re.compile(r'(長|参事|監|官|理事|主幹|幹事|書記|委員)$')
# `role_only` の役職の語尾（「担当課」は葛飾「（総合庁舎推進担当課）」。印字に「長」が無いのでそのまま持つ）
ROLE_END = re.compile(r'(長|参事|主事|監|官|理事|主幹|幹事|書記|委員|管理者|代理者|参考人|公述人|担当課)$')
HONORIFIC = re.compile(r'(君|さん|議員)$')
# 名前に残れば役職の途中で切っている（「松下区議会事務」と「局長」）。長い役職が一覧に無いので止める
NOT_NAME = re.compile(r'議会|委員|監査|事務|福祉|総務|教育')
MAX_NAME = 10  # 名前の長さの上限（「ブランシャー明日香」は9字）


@dataclass(frozen=True)
class Speakers:
    """議会ごとの区側の話し手の印字の宣言。committee は本会議以外のすべての会議（委員会・特別委員会・議会運営委員会）。
    ルールは書いた順に当て、最初に当たったものを使う。"""
    plenary: tuple[str, ...]
    committee: tuple[str, ...]
    roles: tuple[str, ...] = ()
    head: bool = True  # 会議の冒頭の欄を役職の元にするか。欄が「小嶋防災危機管理課長　坂本財政課長」と名前ごと並ぶ議会は偽

    def __post_init__(self) -> None:
        for rule in (*self.plenary, *self.committee):
            if rule not in RULES:
                raise ValueError(f'知らない話し手のルール: {rule}（{", ".join(RULES)}）')

    def rules_for(self, meeting_kind: str) -> tuple[str, ...]:
        return self.plenary if meeting_kind == 'plenary' else self.committee


class UnmatchedSpeakers(Exception):
    """宣言したルールのどれにも当たらない区側の印字があった。"""


def squeeze(text: str) -> str:
    return re.sub(r'[\s　]', '', text)


def unwrap(label: str) -> str:
    """葛飾の「（青木克德区長）」「（区長）」の外側の括弧を外す。「（総務部副参事）（法規担当）」は「総務部副参事（法規担当）」にする。"""
    if m := re.fullmatch(r'（([^（）]+)）(（[^（）]+）)', label):
        return m.group(1) + m.group(2)
    m = re.fullmatch(r'（([^（）]+)）', label)
    return m.group(1) if m else label


def role_paren_name(label: str, printed: str, roles: frozenset[str]) -> tuple[str, str | None] | None:
    m = re.fullmatch(r'(.+)（([^（）]+)）', unwrap(label))
    if not m:
        return None
    name = HONORIFIC.sub('', m.group(2))
    if not name or ROLE_NOTE.search(name):
        return None
    return m.group(1), name


def name_space_role(label: str, printed: str, roles: frozenset[str]) -> tuple[str, str | None] | None:
    m = re.fullmatch(r'([^\s　]+)[\s　]+(.+)', printed.strip())
    if not m:
        return None
    return squeeze(m.group(2)), m.group(1)


def name_role(label: str, printed: str, roles: frozenset[str]) -> tuple[str, str | None] | None:
    """末尾が役職の一覧の役職と合う一番長いものを役職にする。役職の後ろの括弧（「（参事）」）は役職に含める。"""
    text = unwrap(label)
    m = re.fullmatch(r'(.+?)((?:（[^（）]+）)*)', text)
    head, note = (m.group(1), m.group(2)) if m else (text, '')
    # 括弧の中が役職の続きか決まらない印字（「副参事（計画・特命担当）（シティプロモーション推進課長）」）は、括弧まで一覧にあるときだけ当てる
    noted = all(ROLE_NOTE.search(n) for n in re.findall(r'（([^（）]+)）', note))
    for n in range(1, min(MAX_NAME, len(head) - 2) + 1):
        role = head[n:]
        # 一覧に括弧つきの役職（「都市計画課長（参事）」）があれば、括弧の無い短い役職より先に当てる
        if note and role + note in roles or noted and role in roles:
            return None if NOT_NAME.search(head[:n]) else (role + note, head[:n])
    return None


def role_only(label: str, printed: str, roles: frozenset[str]) -> tuple[str, str | None] | None:
    role = unwrap(label)
    # 葛飾の委員会は副区長だけ姓を付ける（「（小林副区長）」）。副区長の前に部課の名前は付かないので、前は名前
    if m := re.fullmatch(r'(.+)副区長', role):
        return '副区長', m.group(1)
    # 役職で終わらない印字（「廣瀬」）は名前かもしれないので分けない（止める）
    return (role, None) if ROLE_END.search(re.sub(r'(（[^（）]*）|［[^［］]*］)+$', '', role)) else None


SPLITTERS: dict[str, Callable[[str, str, frozenset[str]], tuple[str, str | None] | None]] = {
    'role_paren_name': role_paren_name,
    'name_space_role': name_space_role,
    'name_role': name_role,
    'role_only': role_only,
}
# 印字に役職の境目があり、役職の一覧の元になるルール
BOUNDED = ('role_paren_name', 'name_space_role', 'role_only')


def split(label: str, printed: str, rules: Iterable[str], roles: frozenset[str]) -> tuple[str, str, str | None] | None:
    """(当たったルール, 役職, 名前)。どれにも当たらなければ None。"""
    for rule in rules:
        if found := SPLITTERS[rule](label, printed, roles):
            return rule, found[0], found[1]
    return None


def head_roles(lines: Iterable[str]) -> set[str]:
    """会議の冒頭の欄で、役職の語尾で終わる語の後ろに空白を挟んで次の語が続くときの役職（「区長　山本　泰人君」の「区長」）。
    罫線（│）は空白として読む。1行に2人並ぶ欄（「区長　青木英二　副区長　荒牧広志」）も拾う。
    役職と名前が続けて印字された行（中央区の委員会「山本区長」）からは境目が取れないので、行の最後の語は拾わない。"""
    found: set[str] = set()
    for line in lines:
        tokens = re.sub(r'[│├┤┼┬┴┌┐└┘─━┃]', ' ', line).split()
        for token, after in zip(tokens, tokens[1:]):
            token = token.strip('．.、，,')
            if (2 <= len(token) <= 20 and ROLE_TAIL.search(token) and not HONORIFIC.search(token)
                    and not re.search(r'[\d０-９（）()]', token)):
                found.add(token)
    return found


def role_vocabulary(declared: Iterable[str], known: Iterable[str], bounded: Iterable[str], head: Iterable[str]) -> frozenset[str]:
    """`name_role` に使う役職の一覧。2字以上のものだけ（「長」1字で切らない）。"""
    return frozenset(r for r in (*declared, *known, *bounded, *head) if len(r) >= 2)


def assign(speakers: Speakers, meetings: list[tuple[str, set[str], list]], known: Iterable[str]) -> list:
    """区側（official）の発言に役職と名前を入れ、宣言したルールのどれにも当たらない発言を返す。
    meetings は (会議の種類, 冒頭の欄の役職, 発言) の並び。known は D1 に入れ済みのその議会の役職。
    先に境目のあるルールで分けた役職を集めてから、`name_role` に使う。"""
    bounded: set[str] = set()
    head: set[str] = set()
    for kind, roles, speeches in meetings:
        head |= roles if speakers.head else set()
        # `name_role` より前に書いたルールだけ（後ろの `role_only` は、役職の一覧で分けられなかった残りを受けるので役職の元にしない）
        rules = list(itertools.takewhile(lambda r: r in BOUNDED, speakers.rules_for(kind)))
        for s in speeches:
            if s.speaker_kind == 'official' and (found := split(s.speaker_label, s.printed, rules, frozenset())):
                bounded.add(found[1])
    vocabulary = role_vocabulary(speakers.roles, known, bounded, head)
    # 名前の無い印字（豊島の委員会「環境清掃部長」）。冒頭の欄は名前ごと拾うことがあるので使わない
    certain = {*speakers.roles, *known, *bounded}
    unmatched = []
    for kind, _, speeches in meetings:
        for s in speeches:
            s.speaker_role = s.speaker_name = None
            if s.speaker_kind != 'official':
                continue
            if 'name_role' in speakers.rules_for(kind) and unwrap(s.speaker_label) in certain:
                s.speaker_role = unwrap(s.speaker_label)
            elif found := split(s.speaker_label, s.printed, speakers.rules_for(kind), vocabulary):
                s.speaker_role, s.speaker_name = found[1], found[2]
            else:
                unmatched.append(s)
    return unmatched
