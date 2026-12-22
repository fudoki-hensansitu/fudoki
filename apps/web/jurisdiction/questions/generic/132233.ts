import type { QuestionFeed } from '../types'

export const feed: QuestionFeed = {
  "order": [
    "left",
    "grow",
    "new",
    "senkyo",
    "yosan"
  ],
  "questions": [
    {
      "id": "left",
      "q": "使い切れずに余ったお金はある？",
      "big": {
        "value": "364億円",
        "note": "R7年度に使ったお金（当初予算 351億円）"
      },
      "answer": "R7年度の一般会計では、当初予算 **351億円** に対して、決算で使ったのは **364億円** でした。年度の途中の補正予算で予算が増え、当初予算より 13.7億円 多く使っています。\n\n使い切れずに余ったお金（不用額）は、補正後の予算と決算の差で、余りは翌年度の収入（繰越金）になります。ここでは当初予算と比べているので、補正で増えた分は差に入っていません。",
      "source": "R7年度 当初予算書・決算書（一般会計）",
      "follow": [
        "どの事業で予算が余った？"
      ]
    },
    {
      "id": "grow",
      "q": "ここ数年で、いちばん増えた事業は？",
      "big": {
        "value": "+4.5億円",
        "note": "自立支援給付経費（R5年度 → R8年度）"
      },
      "answer": "R5年度とR8年度の当初予算を比べると、いちばん増えたのは [自立支援給付経費](/tokyo/musashimurayama/projects/5afb18c4-5326-5924-b146-f5c216d9ab1b) で、20.2億円 から **24.8億円** になりました。増えた額の大きい順に3つです。\n\n- [自立支援給付経費](/tokyo/musashimurayama/projects/5afb18c4-5326-5924-b146-f5c216d9ab1b) 20.2億円 → 24.8億円（+4.5億円）\n- [児童手当支給経費](/tokyo/musashimurayama/projects/e8bbbf8c-67b7-5b1d-a84e-c01a5661f1aa) 12億円 → 16.2億円（+4.2億円）\n- [立川都市計画道路3・4・17号桜街道線整備事業費](/tokyo/musashimurayama/projects/31ce1945-52a3-5353-9440-a06b632471f9) 9,760万円 → 5.1億円（+4.1億円）\n\n増えた理由は予算書の数字だけではわかりません。工事の時期が重なった、制度が変わったなどが考えられます。",
      "source": "R5年度・R8年度 当初予算書（一般会計）",
      "follow": [
        "new",
        "自立支援給付経費はなぜ増えた？"
      ]
    },
    {
      "id": "new",
      "q": "新しく始まった事業は？",
      "big": {
        "value": "30件",
        "note": "新しく予算書に載った事業"
      },
      "answer": "R8年度の予算書には、前の年度に無かった事業が**30件**載りました。金額の大きい順に6つです。\n\n- [包括的支援事業経費](/tokyo/musashimurayama/projects/d6469e9a-9530-5c23-8339-69c2e9e93c41) 2.3億円\n- [施設整備事業費](/tokyo/musashimurayama/projects/7d0f06e2-6028-5a25-8afd-d14ace450cd4) 4,536万円\n- [大南学園第四中学校施設整備事業費](/tokyo/musashimurayama/projects/de2f6010-c94a-5658-bad3-d05002988af0) 2,935万円\n- [主要市道第71号線整備事業費](/tokyo/musashimurayama/projects/8751c26e-cadf-5fee-8184-4fd4cefbf2d5) 2,573万円\n- [重層的支援体制整備事業経費](/tokyo/musashimurayama/projects/ef8d0d85-96a2-52ed-a947-f63c1a5847ec) 2,559万円\n- [(仮称)公共施設個別施設計画等策定経費](/tokyo/musashimurayama/projects/c0a9b0e2-1a24-575d-ac7e-d749337ebb55) 1,323万円\n\n前の年度の事業の名前が変わったものも、新しい事業として数えていることがあります。",
      "source": "R7年度・R8年度 当初予算書（一般会計）",
      "follow": [
        "grow",
        "包括的支援事業経費では何をする？"
      ]
    },
    {
      "id": "senkyo",
      "field": "gyosei",
      "q": "選挙に、いくら？",
      "big": {
        "value": "3,690万円",
        "note": "市民1人あたり 約520円"
      },
      "answer": "R8年度の当初予算の選挙費は **3,690万円** です。市民1人あたりにすると**約520円**です。選挙費には、選挙管理委員会の運営と、その年に行う選挙の費用が入ります。選挙の無い年は少なく、選挙のある年は多くなります。\n\n主な中身は次のとおりです。\n\n- [職員人件費](/tokyo/musashimurayama/projects/2fd0a2e2-e766-53c6-a7cd-9b40f2863057) 2,704万円\n- [選挙管理委員会事務局経費](/tokyo/musashimurayama/projects/1e445a72-6f0c-54b6-9fad-6e5946127681) 466万円\n- [選挙管理委員会運営経費](/tokyo/musashimurayama/projects/87332cf7-f5f4-55b1-b8a7-a424a4ba1f4a) 282万円\n- [市議会議員選挙経費](/tokyo/musashimurayama/projects/cd2bcb4c-a7ef-5eb0-8db0-8c5eccc06855) 206万円\n- [選挙啓発経費](/tokyo/musashimurayama/projects/8a325803-86ea-56be-a00f-4b53a25e88ac) 32万円",
      "source": "R8年度 当初予算書（一般会計・選挙費）",
      "follow": [
        "yosan",
        "投票率はどのくらい？"
      ]
    },
    {
      "id": "yosan",
      "q": "予算って、誰がどうやって決めるの？",
      "answer": "市の予算は、**市長が案をつくり、市議会が審議して議決する**と決まります。年度は4月から翌年の3月までです。\n\n年度の途中で足りなくなったり、新しい支出が要ったりしたときは補正予算を組み、これも市議会の議決が要ります。使った結果は決算にまとめ、監査委員の審査を受けたあと市議会が認定します。武蔵村山市のR8年度の一般会計の当初予算は 350億円 です。",
      "source": "地方自治法の定めと、武蔵村山市のR8年度 当初予算書",
      "follow": [
        "left",
        "市議会ではどんな議論があった？"
      ]
    }
  ]
}
