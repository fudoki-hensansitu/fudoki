# Queria へ配布する

Queria の公開データセット `fudoki` へ、Queria 用の marts（`pipeline/dbt/models/marts/queria/`）を写す。主キー・キーの宣言は `_models.yml` の `meta.queria`。

## 手順

`F="uvx --from fdl-cli --with queria fdl"`（`--with queria` は push の認証の helper が要る）。

1. `mkdir -p pipeline/.build/queria` のあと、そこで `$F checkout https://data.queria.io/datasets/wwwyo/fudoki/ .fdl/work.sqlite`
2. 全自治体の build と書き出しは、`.github/workflows/queria.yml` を workflow_dispatch で回す（`publish --dry-run --all --queria`）。branch で試すときも手元で build せず、`gh workflow run queria.yml --ref <branch>` で回す。CI は空の作業用カタログに書き出して検査するだけで、Queria には触れない
3. 公開（`fdl commit`・`fdl push`）は、今の fdl では `serving/queria.py` の data path と宣言の置き場が合わず動かない。CI の書き出しも run の外に残らない。CI から公開を通す直しは #1256。直した後の手順は `pipeline/.build/queria` で `FDL_WORKING=.fdl/work.sqlite uvx queria validate` → `$F commit .fdl/work.sqlite -m "…" --author <名前>` → `$F push .fdl/work.sqlite`（`queria login` か `FDL_TOKEN` が要る）

## 決まり

- push した時点で公開される。無料枠は最新の版だけを残す。戻すときは前の commit で作り直して push する
