# packages

- `fiscal/`（`@fudoki/fiscal`）: 歳出・歳入の純粋な型と名称。`cofog-master`（COFOG のコードと名称。pipeline の seed の元で、画面には出さない）と `setsu-master` を export する。歳出の節マスタ（地方自治法施行規則の区分と適用期間）の Git 定義を持つ
- `compare/`（`@fudoki/compare`）: まち比べの問いと地図のデータの形。web の sitemap・地図のデータと samples の compare が読む
- `jurisdictions/`（`@fudoki/jurisdictions`）: 自治体コードと自治体の名称を対応付ける自治体マスタ。`jurisdictions.json` の registry と、都道府県コードからローマ字を引く `prefectures.json` を export する。web はこれらを読まず、名称とローマ字を公開の API から受け取る。コードは総務省の全国地方公共団体コード（6桁・チェックディジット含む）。**自治体の同一性（名称・ocdId）の正本は `jurisdictions/jurisdictions.json`** — 財政データ・調達を同じキーで束ねるので、どれか1層のファイルに同居させない

pipeline が依存する `fiscal/`・`jurisdictions/` は、副作用・I/Oを持たせず、型と名称の定義に留める。
