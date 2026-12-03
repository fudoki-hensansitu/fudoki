// 議会の論点の api の入力と応答（dd.md の 5.）。2026-12-03 に api の論点の口はやめ、web の tool（apps/web/server/assembly/tools.ts）と
// 頁の型（apps/web/server/assembly/domain.ts）に移した（ADR 0059）。当時の設計として残す。
// tsc --strict --noEmit --lib es2022 で検査する。厳密さより読みやすさを優先し、値の形はコメントに書く。
// 項目名はほかの api にそろえて snake_case。

// ----- 1. 論点の一覧  GET /v1/assembly-topics  ・ MCP list_assembly_topics

type ListAssemblyTopicsInput = {
  jurisdiction_code: string      // 131024
  domain?: string                // 分野で絞る
  page_size?: number
  page_token?: string
}
type ListAssemblyTopicsOutput = {
  topics: Topic[]                // 議員の数の多い順
  next_page_token: string | null
}

/** 論点。一覧・詳細・傾向で同じ形 */
type Topic = {
  topic_id: string               // 131024:t001
  name: string
  short: string
  summary: string                // 2〜3文。AI が書いた
  domain: string
  shares: {                      // 終わった直近3年度＋今年度
    fiscal_year: number          // 2025 は R7
    share: number                // 0〜1。論点の区間 ÷ その年度に論点へ振った区間
    partial: boolean             // 途中の年度（今年度か、取り込みが年度の途中から始まる年度）
  }[]
  growth: number | null          // 途中でない年度の最初と最後の差
  members: number                // 取り上げた議員の数
  seats: number | null           // 議会の定数。members が超えたら null
}

// ----- 2. 論点の詳細  GET /v1/assembly-topics/{topic_id}  ・ MCP get_assembly_topic

type GetAssemblyTopicInput = {
  topic_id: string
}
type GetAssemblyTopicOutput = Topic & {
  flow: {                        // 議会での流れ。新しい5会議まで
    meeting_id: string
    held_on: string              // YYYY-MM-DD
    body_name: string            // 予算特別委員会など
    source_url: string           // 会議録の出典
    member: Speech & { span: [number, number] }   // 議員の発言と、論点に近い区間の位置
    official: Speech | null      // 直後の区側の発言。先に議員が話したら null
  }[]
}
type Speech = {
  seq: number                    // 会議の中の発言の番号
  role: string                   // 議員は「議員」、区側は印字の役職
  name: string | null            // 議員はフルネーム、区側は姓
  body: string                   // 発言の全文
}

// ----- 3. 傾向  GET /v1/assembly-topics/trends/{jurisdiction_code}  ・ MCP get_assembly_trend

type GetAssemblyTrendInput = {
  jurisdiction_code: string
}
type GetAssemblyTrendOutput = {
  jurisdiction_code: string
  written_on: string             // YYYY-MM-DD
  lead: string                   // 全体の見立て。傾向は全体が風土記の推測
  items: {                       // 向きごとに4つまで
    direction: 'rising' | 'settling'   // 関心が集まっている・落ち着いてきた
    title: string
    body: string
    topic: Topic
  }[]
}

export type {
  ListAssemblyTopicsInput, ListAssemblyTopicsOutput,
  GetAssemblyTopicInput, GetAssemblyTopicOutput,
  GetAssemblyTrendInput, GetAssemblyTrendOutput,
}
