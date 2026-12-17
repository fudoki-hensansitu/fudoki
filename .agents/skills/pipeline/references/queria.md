# Queria へ配布する

Queria の公開データセット `fudoki` へ、Queria 用の marts（`pipeline/dbt/models/marts/queria/`）を写す。主キー・キーの宣言は `_models.yml` の `meta.queria`。

## 手順

全自治体の build は手元では回さない（`prepare.py` が止める）。`.github/workflows/queria.yml` を workflow_dispatch で回す。`publish` を外すと、空の手元の dataset に clone して build と `fdl commit`（宣言と表の検査）まで行い、Queria には触れない。付けると Queria の dataset から clone して commit のあと `fdl push` まで行う。Queria の dataset の clone と push には repo の secret `FDL_TOKEN` が要る。

手元で試すときは `--jurisdiction` で自治体を絞って `dbt:build`・`serving:queria` を流す（公開しない）。作業用カタログの `fdl clone` と `fdl commit` は `queria.yml` の手順と同じ。

## 決まり

- push した時点で公開される。無料枠は最新の版だけを残す。戻すときは前の commit で作り直して push する
