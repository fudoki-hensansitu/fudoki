# 目黒区 text PDF 決算歳出

`convert.py` は一般会計歳出の物理42–91頁（事項別明細）をPopplerの`-bbox-layout`から組み立てる。測定した頁幅は1190.55pt、左上原点。対象の自治体・資料区分・会計・方向・選定された全頁範囲が異なる入力では停止する。総括の物理8–10頁と事項別明細末尾の歳出合計は、検査operatorの独立出典観測で検算に用い、正式rawや追加の候補表には出力しない。

出典では法定節が最細明細で、事業別の説明欄はない。正式rawは`general-setsu`の1表866行60列を保持する。

款・項・目の予算現額5列、支出済額、繰越3列、不用額、備考を所属経路として展開する。節には金額（予算現額）、支出済額、繰越3列、不用額と備考を持たせる。

金額は桁区切り・△を含む原表記の文字列。円は出典の欄見出しから管理JSONのmetadataへ記録する。節の名称・備考の折り返しは改行で残す。款・項・目の金額は反復されるので、出典の所属経路ごとに一度だけ数える。11款・38項・117目の経路を保持する。

本文の最初の折り返し行は通貨見出し直下、番号・金額行より6.7pt上にある。科目名の3行目は節の番号行と同じ高さになり得るため、科目欄自身の次の科目行までを名称範囲とする。備考の開始は番号・金額行より6.7pt上で、次の行の備考開始までを同一の印字所属として保持する。予備費の「0△181,846,590」は2欄に跨がるPoppler単語であり、測定した305pt境界と印字文字から分離する。

## 再構築

`pipeline/`をcwdにし、保存済み出典のSHAと絶対パスを対応させたJSONを渡す。出力先には未使用のディレクトリを指定する。

```sh
bun run ingestion:convert \
  --manifest ingestion/fiscal/jurisdictions/131105/2025/settlement/expenditure.json \
  --inputs .cache/meguro-2025-settlement-inputs.json \
  --output .cache/meguro-2025-settlement-candidate-new
```

入力出典のSHAは`f519167e438c0ee25e1cfcae0d3c940e748002a02929c893cb727cb3fa8594fb`。通常CLIが出典SHA・scope・管理構造を検査する。変換器の`meguro-observations/parents.json`とbbox HTMLは再生成可能な構築観測であり、独立検査の合格根拠として扱わない。

> 2026-10-14: 変換器は汎用（`fiscal/layouts/generic_text`＋同じ文書の `expenditure.layout.json`）へ移し、削除した。独立検査の道具も使われなくなったので削除した。作り直した候補は `ingestion:verify --candidate <候補dir>`、保存した表は `ingestion:verify` で確かめる。
