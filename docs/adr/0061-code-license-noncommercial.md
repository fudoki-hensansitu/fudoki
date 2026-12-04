# ADR 0061: コードのライセンスを PolyForm Noncommercial 1.0.0 にする

状態: 提案（2026-12-04）。[ADR 0006](0006-license-per-layer.md) のうち、コードを MIT にする部分を置き換える。

## Context

風土記の収益の軸は、自治体に提案する企業向けの分析にする（yuito 12-04）。コードが MIT だと、事業者がパイプライン・api・web をそのまま使って同じ分析を商用で出せる。API・MCP の商用での利用は利用規約で問い合わせ制にしてある（[policies](../prd/mcp-distribution/policies.md)）が、コードには条件が無かった。

yuito 12-04「fudokiのlicenseを非商用のみに変えておきたいね」。

## Decision

1. root の LICENSE を [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0) にする。個人の研究・学習、非営利の団体、教育・公的研究の機関、自治体などの政府機関の利用は認め、商用は support@fudoki.dev で別のライセンスを結ぶ
2. `plugins/fudoki/` は MIT のままにする。中身は manifest と skill の文章で、守るものが少なく、Claude と ChatGPT のディレクトリに出している plugin の条件を変えずに済ませる
3. 第三者のファイル（`.agents/skills/shadcn/`・`.agents/skills/ui-sdk/`・`apps/web/brand/fonts/`）は元のライセンスのまま、LICENSE の適用範囲から外す
4. データは変えない。出典由来の列は各出典の条件、風土記の判断は配布物で宣言する（ADR 0006）。データの商用の利用は、今と同じく API・MCP の利用規約で扱う
5. この変更より前に MIT で公開した版は、受け取った人が MIT のまま使える。取り消せないので、LICENSE と利用規約にそう書く

## Consequences

- コードはオープンソース（OSI の定義）ではなく、ソースを公開したソフトウェアになる。README・紹介でコードを「オープンソース」と書かない
- 外部からの貢献を受けるときは、商用のライセンスを別に出せるよう、貢献の権利の扱い（CLA など）を先に決める。今の commit は yuito と bot だけ
- データを非商用に絞る（CC BY-NC など）ときは、「誰でも使えるオープンデータ」という説明（README・docs・UDC の作品名）と両立しないので、別に決める
