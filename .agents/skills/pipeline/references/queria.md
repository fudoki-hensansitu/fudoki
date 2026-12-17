# Queria へ配布する

Queria の公開データセット `fudoki` へ、Queria 用の marts（`pipeline/dbt/models/marts/queria/`）を写す。主キー・キーの宣言は `_models.yml` の `meta.queria`。

## 手順

全自治体の build は手元では回さない（`prepare.py` が止める）。`.github/workflows/queria.yml` を workflow_dispatch で回すと、空の手元の dataset に `fdl clone` して全件の build と `serving:queria` まで行う（Queria には触れない）。

手元で試すときは `--jurisdiction` で自治体を絞って `dbt:build`・`serving:queria` を流す。作業用カタログの作り方は `queria.yml` と同じ。

公開（`fdl commit`・`fdl push`）は今の fdl では `serving/queria.py` の data path と宣言の置き場が合わず動かない。別で直す（#1256）。

## 決まり

- push した時点で公開される。無料枠は最新の版だけを残す。戻すときは前の commit で作り直して push する
