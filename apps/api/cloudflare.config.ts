import { bindings, defineConfig, exports } from '@cloudflare/config/public'

export default defineConfig({
  worker: {
    name: 'fudoki-api',
    compatibilityDate: '2026-08-23',
    entrypoint: 'src/index.ts',
    domains: ['api.fudoki.dev'],
    workersDev: false,
    previewUrls: false,
    limits: { cpuMs: 200 },
    exports: {
      // 出典の PDF の中継の保持。class を消したので namespace を退役させる
      OriginPdfRelay: exports.durableObject({ state: 'deleted' }),
      // 事業評価の検索（AI Search）の回数を数えていた。class を消したので namespace を退役させる
      EvaluationSearchQuota: exports.durableObject({ state: 'deleted' }),
      // 無料枠を呼び出し元（IP）ごとに日本時間の1日で数える（src/free-tier.ts）
      FreeTierCounter: exports.durableObject({ storage: 'sqlite' }),
      // web のアシスタントだけが Service Binding で呼ぶ内部の RPC（src/source-pages-entrypoint.ts）
      SourcePages: exports.worker(),
      // web の Worker だけが Service Binding で呼ぶ内部の RPC（src/web-entrypoint.ts）。web が api を読む口
      Web: exports.worker(),
    },
    // Workers Logs は月2,000万件を超えると課金。件数の大半は web の頁ごとの RPC（1頁で十数回）とその span なので、
    // 呼び出しのログは1割、trace は1%だけ残す。外からの REST・MCP（fetch）も同じ率になる
    observability: { enabled: true, headSamplingRate: 0.1, traces: { enabled: true, headSamplingRate: 0.01 } },
    env: {
      DB: bindings.d1({ name: 'fudoki-api', id: 'b9b6f209-083e-45b3-a896-1014a17a15f9' }),
      FREE_TIER: bindings.durableObject({ worker: 'fudoki-api', exportName: 'FreeTierCounter' }),
      // GA4 の api secret（GA_API_SECRET）は Worker の secret に手で置く。無ければ呼び出しを GA4 に送らない（src/api-analytics.ts）
    },
  },
})
