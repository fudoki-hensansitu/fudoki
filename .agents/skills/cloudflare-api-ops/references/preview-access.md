# preview の Access と agent の入り方

`pr-<番号>.fudoki.dev` を守る Access app「fudoki previews」の正本は `apps/web/access/previews.json`。`bun run --cwd apps/web access` が差分を出し、`--apply` で寄せる。cf の OAuth（Zero Trust の権限）が要るので CI では回さない。

- agent は service token「fudoki-preview-agent」で入る。値は root の `fnox.toml`（`CF_ACCESS_CLIENT_ID`・`CF_ACCESS_CLIENT_SECRET`）。`bun run --cwd apps/web preview:access <PR番号> curl|cookie` が包む。手元で dbt を回して preview と同じ頁を作らない
- Orca 内蔵ブラウザには `orca set headers` で token を付けない。tab の全リクエスト（フォントや計測など第三者の origin も）に secret が付く。preview のホストに限った `CF_Authorization`（その app だけに効く JWT、24h）を cookie で入れる
- token の期限は1年。残り30日を切ると `access` が差分として出し、`--apply` が延ばす（secret は変わらない）。漏れたら token を消して `--apply` で作り直す（新しい値が fnox に入る）
- 「service-auth」は platform previews と共有の reusable policy で、持ち主の分からない token「fudoki-claude-preview」を通す。`access` は条件を比べるだけで書き換えない
