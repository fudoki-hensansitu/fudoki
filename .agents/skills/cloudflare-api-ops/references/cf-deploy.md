# `cf deploy` と deploy の token

apps/docs（`cf deploy --prebuilt`）に当てはまる。fiscal と samples の deploy は [apps の repo](https://github.com/fudoki-hensansitu/apps) が持つ。

- `cf deploy` は CI（非対話）では、Cloudflare 側の設定とコードの設定に差があると中止する。フラグでは外せない。binding・`observability`・`assets` など config を変えたら、その最初のデプロイだけ手元から `bun run deploy:docs` を実行し、差分を確かめて上書きする。
- 差分に `zone_name`・`enabled`・`previews_enabled` の削除が出ても route は消えない。上書き後に `curl -I` で応答を確かめる。zone を明示する `triggers.fetch({ pattern, zone })` は classic route になるので使わない。
- repo の secret `CLOUDFLARE_API_TOKEN` は deploy-api・deploy-docs・sync-d1 などの共用。fiscal・samples の deploy は、apps の repo の別の token を使う。
