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
      OriginPdfRelay: exports.durableObject({ state: 'deleted' }),
      EvaluationSearchQuota: exports.durableObject({ state: 'deleted' }),
      FreeTierCounter: exports.durableObject({ storage: 'sqlite' }),
      SourcePages: exports.worker(),
      Web: exports.worker(),
    },
    observability: { enabled: true, headSamplingRate: 0.1, redactQueryString: true, traces: { enabled: true, headSamplingRate: 0.01 } },
    env: {
      DB: bindings.d1({ name: 'fudoki-api', id: 'b9b6f209-083e-45b3-a896-1014a17a15f9' }),
      ASSEMBLY_DB: bindings.d1({ name: 'fudoki-assembly', id: 'b9cc47f6-3b1b-40ee-a752-b61c2e7e76ea' }),
      FREE_TIER: bindings.durableObject({ worker: 'fudoki-api', exportName: 'FreeTierCounter' }),
      PLATFORM: bindings.worker({ worker: 'platform' }),
      PLATFORM_INTERNAL_SECRET: bindings.secret(),
      API_KEY_FAILURES: bindings.rateLimit({ namespace: '1004', simple: { limit: 10, period: 60 } }),
      API_CALLER_LIMIT: bindings.rateLimit({ namespace: '1005', simple: { limit: 60, period: 60 } }),
    },
  },
})
