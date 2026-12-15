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
    observability: { enabled: true, headSamplingRate: 0.1, traces: { enabled: true, headSamplingRate: 0.01 } },
    env: {
      DB: bindings.d1({ name: 'fudoki-api', id: 'b9b6f209-083e-45b3-a896-1014a17a15f9' }),
      ASSEMBLY_DB: bindings.d1({ name: 'fudoki-assembly', id: 'FUDOKI_ASSEMBLY_ID' }),
      FREE_TIER: bindings.durableObject({ worker: 'fudoki-api', exportName: 'FreeTierCounter' }),
    },
  },
})
