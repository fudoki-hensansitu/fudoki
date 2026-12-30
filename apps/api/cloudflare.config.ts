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
      Fiscal: exports.worker(),
      Web: exports.worker(),
    },
    observability: { enabled: true, headSamplingRate: 0.1, redactQueryString: true, traces: { enabled: true, headSamplingRate: 0.01 } },
    env: {
      DB: bindings.d1({ name: 'fudoki-api', id: 'b9b6f209-083e-45b3-a896-1014a17a15f9' }),
      ASSEMBLY_DB: bindings.d1({ name: 'fudoki-assembly', id: 'b9cc47f6-3b1b-40ee-a752-b61c2e7e76ea' }),
      FREE_TIER: bindings.durableObject({ worker: 'fudoki-api', exportName: 'FreeTierCounter' }),
      PLATFORM: bindings.worker({ worker: 'platform', exportName: 'Usage' }),
      MCP_RESOURCE: bindings.text('https://api.fudoki.dev/mcp'),
      MCP_AUTHORIZATION_SERVER: bindings.text('https://courteous-moth-08.authkit.app'),
    },
  },
})
