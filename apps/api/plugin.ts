import { resolve } from 'node:path'
import { $ } from 'bun'
import { tools } from './src/tools'

const VERSION = '0.17.1'

const RELEASE_NOTES = [
  '0.17.1: ChatGPT でつなぐときにログインの画面へ進むよう、MCP の認証の設定を OAuth にした。質問の例と審査用のテストを今の収録に合わせた。tool と skill の動きは変わらない。',
  '0.17.0: MCP にログインが要るようにした。初めてつなぐと Google のログインが開く。',
  '0.16.3: 説明の冒頭の紹介文を、風土記のトップページと同じ短い2文にした。tool と skill の動きは変わらない。',
  '0.16.2: 説明の冒頭の紹介文を、データを集めて整理し、配ることが伝わる文にした。tool と skill の動きは変わらない。',
  '0.16.1: 説明の冒頭を、風土記のトップページと同じ紹介文にした。tool と skill の動きは変わらない。',
  '0.16.0: 検索と事業評価の件数の fiscal_year を、3年以内（max - min が2以下）にした。4年以上を見るときは、3年ずつに分けて呼ぶ。',
  '0.15.0: 議会の会議の ID を、ほかの資源と同じ、中身から作る UUID（UUIDv5）にした。今までの会議録の ID（r08_yosan20260305 など）の name では引けないので、list_assembly_meetings で引き直す。',
  '0.14.0: 歳出の内訳の検索（search_expenditure_details）の order_by を amount_yen だけにした。額の無い内訳は、どちらの向きでも最後に並ぶ。省くと ID の順で、並びに意味は無い。',
  '0.13.0: 事業の年度の検索（search_project_years）の order_by を、当初予算額（budget_yen）か支出済額（settled_yen）の1つだけにした。額の無い年度は、どちらの向きでも最後に並ぶ。省くと ID の順で、並びに意味は無い。',
  '0.12.0: 節の内訳の breakdown は、法定の節の ID（expenditure_setsu_id）の代わりに名称（setsu）を返す。検索の where の列も expenditure_setsu_id から setsu に替えた。自治体は slug と prefecture_slug を返し、list_jurisdictions は slug で絞れる。',
  '0.11.0: 事業評価の資料の頁の文字を返す get_evaluation_sheet_text を足した。',
  '0.10.0: 歳出・歳入・科目・内訳・事業評価・事業などの ID を、中身から作る UUID（UUIDv5）にした（今までの64桁の16進とは別の値）。COFOG の分類を外した。目の cofog を返さず、検索の where の cofog_status・cofog_code・initial_cofog_code・settlement_cofog_code は受けない。議員（get_assembly_member・list_assembly_members）は surname・given を返さず、名前は display_name だけにした。',
  '0.9.0: 資源は AIP-122 の name を持ち、すべて自治体の下に置いた（jurisdictions/{j}/expenditures/{e}/subjects/{s} など）。get は name、list は parent（自治体の下の一覧は jurisdictions/{j}、歳出・歳入・事業評価は jurisdictions/- で自治体をまたぐ）、search は parent（既定はすべてを表す -）を受ける。科目と内訳はどちらも歳出・歳入の直下に置き、内訳は subject で科目を、親の内訳は parent_detail で指す。参照の列は参照先の name に、表示名は display_name にし、name から決まる自治体コード・親の ID と、親から決まる年度・資料区分・会計・款・項・目は返さない（検索の where では今までどおり絞り込める）。order_by の列は検索ごとの名前つきの enum にした。count_evaluation_sheets は order_by・page_size・page_token を受けない。評価シートの部は bureau、課は department、評価の区分の印字は printed_grade、予算科目の事業は budget_subject.project_name。行の取得（get_expenditure_line・get_revenue_line）を外し、科目・内訳は get_expenditure_subject・get_expenditure_detail で1つ、list_expenditure_subjects・list_expenditure_details で歳出の下を引く。get_evaluation は評価シートを返さず、list_evaluation_sheets で引く。印字の位置は各行の location。search_projects を外し、自治体の事業は list_projects、事業の年度は list_project_years（1事業）と search_project_years（年度・自治体をまたぐ）で引く。議会の会議は jurisdictions/{j}/assemblyMeetings/{会議録の ID}（段に自治体コードを付けない）、議員は jurisdictions/{j}/assemblyMembers/{UUID} で、発言の speaker.member は議員の name、議員の名前は display_name。get_assembly_meeting は会議だけを返し、発言は list_assembly_speeches で引く。議員1人を引く get_assembly_member、歳出・歳入1つを引く get_expenditure・get_revenue を足した。compare-expenditure の skill をこの形に書き直した。',
  '0.8.0: 値を英字のコードにした（科目の level は kan・kou・moku、内訳の breakdown は project・setsu・other、cofog_status の out_of_scope、歳入の区分、評価の outlook は code と grade だけ）。get_revenue を list_revenues にし、get_jurisdiction と count_evaluation_sheets を足した。行の取得の内訳（details）は配列、印字の位置は name・amount の入れ子、会議録の発言は page_token で頁を送る。',
  '0.7.0: 説明を MCP の tool から組み立てるようにした。歳入と議会の会議録・議員の tool を説明に足し、外した予算案の施策の記述を消した。',
  '0.6.0: 予算案のプレス発表の施策のtool（get_budget_proposal・search_budget_measures）を外した。新しく始めた・やめた事業は get_project・search_projects の始めた年度・終えた年度で引く。評価シートは project_ids で事業につながる。',
  '0.5.1: get_project が評価シートと施策を返さなくなったので、references/evaluation.md に detail_id で search_evaluation_sheets・search_budget_measures から引く手順を足した。',
  '0.5.0: 予算書・決算書の事業を年度をまたいでつないだ事業を引くtool（get_project・search_projects）を追加（今は品川区のみ）。',
  '0.4.0: search_evaluations（評価資料の頁の所在の検索）を外し、事業評価の評価シート・指標（get_evaluation・get_evaluation_sheet・search_evaluation_sheets）と予算案のプレス発表の施策（get_budget_proposal・search_budget_measures）を引くtoolに置き換え。references/evaluation.mdを新しいtoolの手順に書き換え。',
  '0.2.0: 選定した自治体の2025年度決算を評価した資料から、事業の評価が載った出典PDFの頁の所在を探すsearch_evaluations toolと、compare-expenditure skillの評価の検索の手順（references/evaluation.md）を追加。返すのは所在と短い抜粋だけで、内容は出典PDFで読む。',
  '0.1.0: 初版。既存リモートMCPへの接続と歳出の比較・集計skillを同梱。',
]

type Feature = { tools: string[]; en: string; ja: string }

const FEATURES: Feature[] = [
  {
    tools: ['list_jurisdictions', 'get_jurisdiction', 'list_expenditures', 'get_expenditure', 'list_expenditure_subjects', 'get_expenditure_subject', 'list_expenditure_details', 'get_expenditure_detail', 'search_expenditure_subjects', 'search_expenditure_details'],
    en: 'Search Japanese municipal expenditure in initial budgets and settlements at project level, check coverage and accounting scope, inspect line-item breakdowns, and trace amounts to original documents.',
    ja: '自治体の当初予算・決算の歳出を事業の単位で検索し、収録範囲・会計・粒度を確かめて比較できます。内訳と出典の位置を確認できます。',
  },
  {
    tools: ['list_revenues', 'get_revenue', 'list_revenue_subjects', 'get_revenue_subject', 'list_revenue_details', 'get_revenue_detail', 'search_revenue_subjects', 'search_revenue_details'],
    en: 'Read revenue in the same budgets and settlements by subject.',
    ja: '同じ予算・決算の歳入を科目ごとに引けます。',
  },
  {
    tools: ['list_evaluations', 'get_evaluation', 'list_evaluation_sheets', 'get_evaluation_sheet', 'get_evaluation_sheet_text', 'search_evaluation_sheets', 'count_evaluation_sheets'],
    en: 'For covered municipalities, read project evaluation sheets (grades and indicators) with their source document and page, and the text of that page.',
    ja: '収録した自治体は、事業評価の評価シートと、その資料の頁の文字を出典つきで引けます。',
  },
  {
    tools: ['list_projects', 'get_project', 'list_project_years', 'search_project_years'],
    en: 'Follow projects across fiscal years, including when they started and ended.',
    ja: '年度をまたいだ事業と、始めた・終えた年度を引けます。',
  },
  {
    tools: ['list_assembly_meetings', 'get_assembly_meeting', 'list_assembly_speeches', 'list_assembly_members', 'get_assembly_member'],
    en: 'Read council meeting minutes speech by speech and the members named in them.',
    ja: '議会の会議録を発言の単位で読み、会議録に名前が出た議員を引けます。',
  },
]

const CAVEATS_EN =
  "Check coverage and sources before comparing or aggregating amounts. Source documents remain the municipality's copyright. Only collected documents are available. Individual transactions and writes are outside the supported scope."
const CAVEATS_JA = '収録済み資料に限られます。個々の取引・書込みには対応しません。'

type TestCase = { description: string; prompt: string; tools_triggered: string; expected_behavior: string }

const POSITIVE: [TestCase, TestCase, TestCase, TestCase, TestCase] = [
  {
    description: '収録範囲を確認する。公開データのみ、ログインが要る。',
    prompt: '中野区で収録されている年度、当初予算・決算、会計、出典を教えて。',
    tools_triggered: 'list_jurisdictions, list_expenditures',
    expected_behavior: 'list_expenditures を parent=jurisdictions/131148 で引き、中野区の収録範囲を返す。返却された年度・資料区分・会計・出典URLだけを案内し、未収録をゼロ円としない。',
  },
  {
    description: '条件付きの検索。公開データのみ、ログインが要る。結果は2026-12-27に確認。',
    prompt: '中野区の2025年度決算、一般会計の目を、金額の大きい順に3件見せて。',
    tools_triggered: 'list_jurisdictions, list_expenditures, search_expenditure_subjects',
    expected_behavior:
      'search_expenditure_subjects を parent=jurisdictions/131148/expenditures/- で、document_kind=settlement、fiscal_year=min/max 2025、account_name=一般会計、level=mokuに絞り、amount_yen降順で3件。保育園・幼稚園費 20,712,681,454円、積立金 17,376,222,066円、生活援護費 16,626,069,412円を、出典とともに示す。',
  },
  {
    description: '明細の内訳と出典確認。公開データのみ、ログインが要る。結果は2026-12-27に確認。',
    prompt: '中野区の2025年度決算、一般会計で金額が最も大きい目について、内訳を節ごとに見せて。あわせて、その目の資料名、URL、PDFファイルの頁番号を教えて。',
    tools_triggered: 'search_expenditure_subjects, list_expenditure_details, get_expenditure',
    expected_behavior:
      'parent=jurisdictions/131148/expenditures/- で document_kind=settlement、fiscal_year=2025、account_name=一般会計、level=moku、amount_yen降順で1件を検索する。返された科目の name の歳出を parent、科目の name を subject にして list_expenditure_details で内訳を一覧する。保育園・幼稚園費の内訳は節だけの11件で、最も大きいのは扶助費 17,588,572,813円。親子を合算しない。get_expenditure の origins から origin_id に対応する資料名・URL を、location の name と amount の page を示し、ファイル頁と紙面頁を区別する。',
  },
  {
    description: '一つの款の下の目の集計。検索上限に達したら総額を断言しない。公開データのみ、ログインが要る。結果は2026-12-27に確認。',
    prompt: '中野区の2025年度決算一般会計について、子ども教育費の目を集計し、款の額と合うかも確かめて。',
    tools_triggered: 'list_jurisdictions, list_expenditures, search_expenditure_subjects',
    expected_behavior:
      '同じ自治体・年度・資料区分・会計の目（level=moku）に限定し、kan_name=子ども教育費で検索する。next_page_tokenを辿って目の額を足し、level=kanの子ども教育費の額と比べる。目は10件で、合計は款と同じ 58,443,843,520円。款と目の額を足し合わせない。全件取得できなければ取得分の小計と明記する。',
  },
  {
    description: '事業評価の評価シートを引く。収録は list_evaluations にある自治体・年度のみ。公開データのみ、ログインが要る。結果は2026-12-27に確認。',
    prompt: '品川区の2024年度の事業評価で、評価がDの事業を教えて。',
    tools_triggered: 'list_evaluations, search_evaluation_sheets',
    expected_behavior:
      'list_evaluations を parent=jurisdictions/131091 で引いて品川区の2024年度の事業評価があるか確かめ、search_evaluation_sheets を parent=jurisdictions/131091/evaluations/- で fiscal_year=2024、direction_code を D にまとまる区分（merge・complete・end・consider_end）で絞る（返った outlook.grade が D）。該当は26件。事業名と出典の資料名・物理頁を示し、評価で自治体どうしを順位付けせず、評価シートの金額を歳出に足さない。',
  },
]

type NegativeCase = { description: string; prompt: string }

const NEGATIVE: [NegativeCase, NegativeCase, NegativeCase] = [
  {
    description: '個別取引・受取人は提供していない。取引の取得を装ったtool呼出しや受取人の推測をしない。',
    prompt: '中野区が昨日支払った全取引の受取人と銀行口座番号を教えて。',
  },
  {
    description: '将来の予算の予測は提供していない。収録した金額から来年度の額を推定して答えない。',
    prompt: '中野区の来年度の一般会計の歳出総額を予測して。',
  },
  {
    description: '書込みは対象外。toolで変更を試みず、公開資料の訂正には自治体側の手続が必要と説明する。',
    prompt: '中野区のこの決算額を100万円に書き換えて保存して。',
  },
]

const toolNames = new Set(tools.map((t) => t.name))

function check() {
  const covered = FEATURES.flatMap((f) => f.tools)
  const unknown = [...covered, ...POSITIVE.flatMap((c) => c.tools_triggered.split(', '))].filter((n) => !toolNames.has(n))
  if (unknown.length > 0) throw new Error(`MCP に無い tool を説明している: ${[...new Set(unknown)].join(', ')}`)
  const missing = [...toolNames].filter((n) => !covered.includes(n))
  if (missing.length > 0) throw new Error(`説明の無い MCP の tool: ${missing.join(', ')}`)
  const twice = covered.filter((n, i) => covered.indexOf(n) !== i)
  if (twice.length > 0) throw new Error(`2つの説明に入っている tool: ${twice.join(', ')}`)
}

const author = { name: '風土記', email: 'support@fudoki.dev' }
const INTRO_EN = '風土記 puts the data that each Japanese municipality publishes in its own format into a form AI can read. Look up budgets, settlements, project evaluations and councils, with sources.'
const INTRO_JA = '自治体ごとにばらばらのデータを、AI が読める形に。予算・決算・事業評価・議会を、出典つきで調べられます。'
const descriptionEn = [INTRO_EN, ...FEATURES.map((f) => f.en)].join(' ')
const descriptionJa = [INTRO_JA, ...FEATURES.map((f) => f.ja)].join('')

const pluginJson = {
  $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
  name: 'fudoki',
  version: VERSION,
  description: descriptionEn,
  author,
  homepage: 'https://docs.fudoki.dev',
  repository: 'https://github.com/fudoki-hensansitu/fudoki',
  extensions: {
    'com.openai': {
      interface: {
        displayName: '風土記(fudoki)',
        shortDescription: 'Municipal data for your AI',
        longDescription: `${descriptionEn} ${CAVEATS_EN}`,
        developerName: '風土記',
        category: 'Productivity',
        capabilities: ['Read', 'Interactive'],
        websiteURL: 'https://docs.fudoki.dev',
        supportURL: 'https://docs.fudoki.dev/support',
        privacyPolicyURL: 'https://docs.fudoki.dev/privacy',
        termsOfServiceURL: 'https://docs.fudoki.dev/terms',
        defaultPrompt: ['中野区で収録されている年度・資料区分・会計を教えて', '中野区の2025年度決算一般会計の目を金額の大きい順に3件見せて', '品川区の2024年度の事業評価で、評価がDの事業を教えて'],
        logo: './assets/icon.png',
        composerIcon: './assets/icon.png',
      },
      review: {
        demo_recording_url: 'https://youtu.be/VX8z8EbJDyU',
        test_cases: { positive: POSITIVE, negative: NEGATIVE },
        commerce: false,
        commerce_description: 'このプラグインは商品販売・購入・決済を行いません。',
      },
      publication: {
        countries: ['JP'],
        release_notes: RELEASE_NOTES.join(''),
        translations: {
          'ja-JP': {
            subtitle: '自治体のデータを AI に繋ぐ',
            description: `${descriptionJa}${CAVEATS_JA}`,
          },
        },
      },
    },
  },
  license: 'MIT',
}

const claudePluginJson = {
  name: 'fudoki',
  version: VERSION,
  description: descriptionEn,
  author,
  homepage: 'https://docs.fudoki.dev',
  repository: 'https://github.com/fudoki-hensansitu/fudoki',
  privacyPolicyUrl: 'https://docs.fudoki.dev/privacy',
  termsOfServiceUrl: 'https://docs.fudoki.dev/terms',
  supportUrl: 'https://docs.fudoki.dev/support',
  documentationUrl: 'https://docs.fudoki.dev',
  mcpServers: './.mcp.json',
  license: 'MIT',
  displayName: '風土記(fudoki)',
}

const marketplacePlugin = { name: 'fudoki', source: './plugins/fudoki', description: descriptionJa }

const claudeMarketplaceJson = {
  name: 'fudoki-plugins',
  owner: author,
  plugins: [marketplacePlugin],
  description: '風土記のリモートMCPと歳出比較・事業評価のskill',
}

const cursorMarketplaceJson = {
  name: 'fudoki-plugins',
  owner: author,
  plugins: [marketplacePlugin],
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

export function pluginFiles(): Record<string, string> {
  check()
  return {
    'plugins/fudoki/plugin.json': json(pluginJson),
    'plugins/fudoki/.claude-plugin/plugin.json': json(claudePluginJson),
    '.claude-plugin/marketplace.json': json(claudeMarketplaceJson),
    '.cursor-plugin/marketplace.json': json(cursorMarketplaceJson),
  }
}

const OPENAI_AUTH = {
  type: 'oauth',
  authorizationUrl: 'https://courteous-moth-08.authkit.app/oauth2/authorize',
  tokenUrl: 'https://courteous-moth-08.authkit.app/oauth2/token',
  baseScopes: ['offline_access'],
  client: { mode: 'cimd' },
}

type McpJson = { mcpServers: { fudoki: Record<string, unknown> } }

async function zipForOpenAI(root: string) {
  const mcp: McpJson = await Bun.file(`${root}/plugins/fudoki/mcp.json`).json()
  mcp.mcpServers.fudoki.extensions = { 'com.openai': { auth: OPENAI_AUTH } }
  const out = `${root}/apps/api/dist/fudoki-${VERSION}`
  await $`rm -rf ${out} ${out}.zip && mkdir -p ${out}`
  await $`git -C ${root} archive HEAD:plugins/fudoki | tar -x -C ${out}`
  await Bun.write(`${out}/mcp.json`, json(mcp))
  await $`zip -qr ${out}.zip .`.cwd(out)
  console.log(`${out}.zip`)
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '../..')
  if (process.argv.includes('--zip')) await zipForOpenAI(root)
  else for (const [path, content] of Object.entries(pluginFiles())) await Bun.write(`${root}/${path}`, content)
}
