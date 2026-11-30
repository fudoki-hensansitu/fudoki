// 議会の論点の api の入力と応答（dd.md の 5.）。実装では apps/api/src/topic/ の zod に書き直す。
// tsc --strict --noEmit --lib es2022 で検査する。項目名はほかの api にそろえて snake_case。

type JurisdictionCode = string   // 全国地方公共団体コード6桁
type TopicId = string            // 131024:t001
type MeetingId = string
type FiscalYear = number         // 4月〜翌3月。2025 は R7
type DateString = string         // YYYY-MM-DD
type DomainId = string           // DOMAIN_FRAMES の id
type Url = string
type PageToken = string

// ----- 共通

/** 年度ごとの割合。その論点の区間の数 ÷ その年度にどれかの論点に振った区間の数 */
type YearShare = {
  fiscal_year: FiscalYear
  share: number                  // 0〜1
  partial: boolean               // 今年度（途中）
}

/** 一覧・傾向の項目に入る論点 */
type TopicSummary = {
  topic_id: TopicId
  name: string
  short: string
  summary: string                // 2〜3文。AI が書いた
  domain: DomainId
  shares: YearShare[]            // 窓（終わった直近3年度＋今年度）の分
  growth: number | null          // 終わった年度の最初と最後の割合の差。終わった年度が2つ未満なら null
  members: number                // 窓の中でこの論点の区間を持つ議員の数
  seats: number | null           // 窓の最後の日の議会の定数。members が定数を超えたら null（席の点を出さない）
}

/** 話し手。議員は役職を「議員」にそろえ名前はフルネーム、区側は印字の役職と姓。分けられないときは role に印字のまま */
type Speaker = {
  role: string
  name: string | null
}

// ----- 1. 論点の一覧  GET /v1/assembly-topics  ・ MCP list_assembly_topics

type ListAssemblyTopicsInput = {
  jurisdiction_code: JurisdictionCode
  domain?: DomainId
  page_size?: number
  page_token?: PageToken
}
type ListAssemblyTopicsOutput = {
  topics: TopicSummary[]         // 議員の数の多い順。窓に区間の無い論点は出さない
  next_page_token: PageToken | null
}

// ----- 2. 論点の詳細  GET /v1/assembly-topics/{topic_id}  ・ MCP get_assembly_topic

type GetAssemblyTopicInput = {
  topic_id: TopicId
}
type GetAssemblyTopicOutput = TopicSummary & {
  flow: FlowMeeting[]            // 新しい5会議まで
}
/** 議会での流れの1会議。区間の類似度の上位70%の会議から開催日の新しい順に選ぶ */
type FlowMeeting = {
  meeting_id: MeetingId
  held_on: DateString
  body_name: string              // 会議の場（予算特別委員会など）
  source_url: Url                // 会議録の出典
  member: {
    speaker: Speaker
    seq: number                  // 会議の中の発言の番号
    span: [number, number]       // 一番近い区間の位置（body の UTF-16）
    body: string                 // 発言の全文
  }
  official: {                    // 直後の区側の発言。先に議員が話したら null
    speaker: Speaker
    seq: number
    body: string
  } | null
}

// ----- 3. 傾向  GET /v1/assembly-topics/trends/{jurisdiction_code}  ・ MCP get_assembly_trend

type GetAssemblyTrendInput = {
  jurisdiction_code: JurisdictionCode
}
type GetAssemblyTrendOutput = {
  jurisdiction_code: JurisdictionCode
  written_on: DateString
  lead: string                   // 全体の見立て。傾向は全体が風土記の推測
  items: TrendItem[]             // 向きごとに4つまで
}
type TrendItem = {
  direction: 'rising' | 'settling'   // 関心が集まっている・落ち着いてきた
  title: string
  body: string                   // 「〜と考えられます」の調子
  topic: TopicSummary            // 指している論点（一覧と同じ形）
}

export type {
  ListAssemblyTopicsInput, ListAssemblyTopicsOutput,
  GetAssemblyTopicInput, GetAssemblyTopicOutput,
  GetAssemblyTrendInput, GetAssemblyTrendOutput,
}
