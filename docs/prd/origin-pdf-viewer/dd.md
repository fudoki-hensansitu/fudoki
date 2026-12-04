# 出典 PDF の該当箇所の表示 — 設計

MCP Apps の View の中で PDF を描く部分は [ADR 0061](../../adr/0061-drop-mcp-apps-view.md)（2026-12-04）でやめ、この設計に残るのは中継だけ。View の描画・見開き・検証の記録は git の履歴に残る。

## 中継と保持

`GET /v1/expenditures/origins/{origin_id}/pdf` は D1 の `fiscal_origin` から URL・形式を読む。URL を入力として受けず、query の追加も拒否する。PDF の HTTP(S) URL の直接取得だけを対象とし、認証情報、非標準ポート、IP アドレス、localhost、内部向けホスト名を拒否する。リダイレクトは追わない。自治体側の移転には出典 URL を案内する。この境界なら、公開 URL に付随する任意の転送先を中継する権限を持たずに済む。

表示用の SQLite Durable Object `OriginPdfRelay` を1つ使う。取得 URL をキーに成功した PDF・取得日時を24時間保持し、期限後は条件付き要求を使わず全文を再取得する。成功には HTTP 200、PDF の Content-Type、先頭の `%PDF-` が必要。ファイル内容と取り込み時の sha256 は比較しない。非公開 R2 は参照しない。

全リクエストを直列化し、同じ URL の同時閲覧も1回の取得で満たす。要求上限は全利用者合計120回/分、自治体への取得試行は全 URL 合計6回/分、同じ URL は1回/分。固定の60秒窓で Durable Object の storage に記録し、再起動でも制約を保つ。取得失敗時は試行回数だけを残し、成功キャッシュは作らない。各取得は接続と本文読取りを含め20秒、実読取り32 MiBまで。Content-Length は早期拒否にも使い、実読取りでも上限を確かめる。上限超過は429/502/504で返し、UIでは表示失敗として URL と頁番号を案内する。

有効なキャッシュは最大16 URL（最大512 MiB）。満杯時は新規取得を断り、期限内のPDFを追い出して再取得を増やすことを避ける。64 KiB の分割値とメタデータを同一トランザクションで保存する。期限切れは要求時と alarm で削除する。保持期限を過ぎたPDFは返さず、取得失敗でも古いPDFを使わない。Cloudflare の基盤によるバックアップはサービスの表示・再利用経路に含めない。

直列化は、取得中に既存PDFの閲覧も待つという制約を持つ。PoCでは同時取得による128 MBのisolateメモリ超過を避け、取得回数・保持件数と期限内再利用を一か所で守ることを優先した。HTTP Worker/DOに接続中の固定wall-time上限はないが、clientの切断や基盤の更新による中断はあり得る（[Cloudflareの制約](https://developers.cloudflare.com/workers/platform/limits/#wall-time-limits-by-invocation-type)）。利用の増加に伴う取得の並列化・保持件数の拡大は、上限とメモリを再設計して行う。16件は最大512 MiBに保持を制限する値で、LRUによる期限前の追出しは期限内再利用の約束を崩すため採用しない。

中継には既存の提供停止スイッチを適用する。ブラウザ向けは資格情報なしの CORS `*` とし、取得 URL・取得日時を公開ヘッダーで返す。応答は `no-store` にし、再利用と期限は中継側だけが管理する。MCP の tool や既存 REST の schema は変更しない。

自治体側の WAF が、Cloudflare Worker からの取得に付く `CF-Worker` ヘッダを理由に 403 を返す場合がある（2026-10-14 に中央区の出典で実測。取得を Worker 本体でなく利用者近傍の拠点へ移しても同じで、中継側では回避できない）。この場合は中継・描画を諦め、UI が出典 URL の `#page=` を開く案内（「出典の◯ページ」）へ切り替える。同種の「PDF を中継する」機能を足すときは、取得元の拒否を「拠点が海外だから」等と推測せず、ヘッダの有無を変えた A/B を先に試す。

## 検証

Miniflare の Worker・D1・Durable Object をローカルで起動し、独立した試験用自治体 HTTP サーバーへ中継の実要求を流す（`apps/api/tests/origin-pdf-api.e2e.ts`）。失敗/任意URL拒否/サイズ/時間/頻度/キャッシュ期限を検証する。

参照: [Durable Objects の制約](https://developers.cloudflare.com/durable-objects/platform/limits/)、[SQLite storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)。
