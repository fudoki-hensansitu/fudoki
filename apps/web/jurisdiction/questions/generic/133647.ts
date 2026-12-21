import type { QuestionFeed } from '../types'

export const feed: QuestionFeed = {
  "order": [
    "senkyo",
    "yosan"
  ],
  "questions": [
    {
      "id": "senkyo",
      "field": "gyosei",
      "q": "選挙に、いくら？",
      "big": {
        "value": "807万円",
        "note": "村民1人あたり 約4,720円"
      },
      "answer": "R4年度の当初予算の選挙費は **807万円** です。村民1人あたりにすると**約4,720円**です。選挙費には、選挙管理委員会の運営と、その年に行う選挙の費用が入ります。選挙の無い年は少なく、選挙のある年は多くなります。\n\n主な中身は次のとおりです。\n\n- [村長選挙費](/tokyo/kozushima/projects/0aad06ea-7743-57b1-ac97-162c98b09782) 465万円\n- [参議院議員選挙費](/tokyo/kozushima/projects/ee4aa749-70de-5bbb-ae5b-0d92db9e9fa9) 328万円\n- [選挙管理委員会費](/tokyo/kozushima/projects/7029300b-d0e0-53ad-a7f7-c96ae17a0cc3) 12万円\n- [明るい選挙推進費](/tokyo/kozushima/projects/16eed31c-1e36-5007-bcf2-6ecf5b9a1f52) 2万円",
      "source": "R4年度 当初予算書（一般会計・選挙費）",
      "follow": [
        "yosan",
        "投票率はどのくらい？"
      ]
    },
    {
      "id": "yosan",
      "q": "予算って、誰がどうやって決めるの？",
      "answer": "村の予算は、**村長が案をつくり、村議会が審議して議決する**と決まります。年度は4月から翌年の3月までです。\n\n年度の途中で足りなくなったり、新しい支出が要ったりしたときは補正予算を組み、これも村議会の議決が要ります。使った結果は決算にまとめ、監査委員の審査を受けたあと村議会が認定します。神津島村のR4年度の一般会計の当初予算は 30.3億円 です。",
      "source": "地方自治法の定めと、神津島村のR4年度 当初予算書",
      "follow": [
        "村議会ではどんな議論があった？"
      ]
    }
  ]
}
