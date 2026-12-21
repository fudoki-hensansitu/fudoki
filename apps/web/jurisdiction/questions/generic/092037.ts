import type { QuestionFeed } from '../types'

export const feed: QuestionFeed = {
  "order": [
    "grow",
    "new",
    "senkyo",
    "yosan"
  ],
  "questions": [
    {
      "id": "grow",
      "q": "ここ数年で、いちばん増えた事業は？",
      "big": {
        "value": "+29.6億円",
        "note": "栃木文化会館施設整備事業費（R6年度 → R8年度）"
      },
      "answer": "R6年度とR8年度の当初予算を比べると、いちばん増えたのは [栃木文化会館施設整備事業費](/tochigi/tochigi/projects/a42fef34-6adc-5ed3-82b9-f0b856879a81) で、2,906万円 から **29.9億円** になりました。増えた額の大きい順に3つです。\n\n- [栃木文化会館施設整備事業費](/tochigi/tochigi/projects/a42fef34-6adc-5ed3-82b9-f0b856879a81) 2,906万円 → 29.9億円（+29.6億円）\n- [(仮称)栃木東地域学校給食センター整備事業費](/tochigi/tochigi/projects/abd826fb-bf15-593e-80f2-8f7c47a38d0b) 1,346万円 → 12.1億円（+11.9億円）\n- [中小企業向け資金融資預託金](/tochigi/tochigi/projects/b11ec285-7f83-5998-9f28-6235bd7ffa19) 16.7億円 → 28.3億円（+11.6億円）\n\n増えた理由は予算書の数字だけではわかりません。工事の時期が重なった、制度が変わったなどが考えられます。",
      "source": "R6年度・R8年度 当初予算書（一般会計）",
      "follow": [
        "new",
        "栃木文化会館施設整備事業費はなぜ増えた？"
      ]
    },
    {
      "id": "new",
      "q": "新しく始まった事業は？",
      "big": {
        "value": "75件",
        "note": "新しく予算書に載った事業"
      },
      "answer": "R8年度の予算書には、前の年度に無かった事業が**75件**載りました。金額の大きい順に6つです。\n\n- [会計年度任用職員人件費(人事課)](/tochigi/tochigi/projects/aabc82af-d50f-5d71-b759-cbd3b024c480) 1.2億円\n- [防災重点農業用ため池整備事業費](/tochigi/tochigi/projects/68dd1cd7-21a8-54ea-966d-acd33360c702) 9,331万円\n- [栃木北中学校スクールバス運行事業費](/tochigi/tochigi/projects/62eaae88-f16a-5586-9e6f-f8e40c6d6481) 8,738万円\n- [中学校屋内運動場空調設備管理費](/tochigi/tochigi/projects/759b4a6d-1c6f-563e-a6bc-5f6f05db3e55) 7,218万円\n- [市道1066号線道路改良事業費(藤岡富吉1区)](/tochigi/tochigi/projects/c3517559-c2da-5f41-82e3-ba1e8c02f890) 4,200万円\n- [地球温暖化対策基金積立金](/tochigi/tochigi/projects/1baa8ee3-0bdd-59a1-a4e3-b93f903b04e2) 3,935万円\n\n前の年度の事業の名前が変わったものも、新しい事業として数えていることがあります。",
      "source": "R7年度・R8年度 当初予算書（一般会計）",
      "follow": [
        "grow",
        "会計年度任用職員人件費(人事課)では何をする？"
      ]
    },
    {
      "id": "senkyo",
      "field": "gyosei",
      "q": "選挙に、いくら？",
      "big": {
        "value": "2.1億円",
        "note": "市民1人あたり 約1,360円"
      },
      "answer": "R8年度の当初予算の選挙費は **2.1億円** です。市民1人あたりにすると**約1,360円**です。選挙費には、選挙管理委員会の運営と、その年に行う選挙の費用が入ります。選挙の無い年は少なく、選挙のある年は多くなります。\n\n主な中身は次のとおりです。\n\n- [市長及び市議会議員選挙費](/tochigi/tochigi/projects/550228fd-feca-5dfb-9e9b-99b43fa721a6) 1.5億円\n- [職員人件費3人](/tochigi/tochigi/projects/f5fcdbee-effa-5c7b-988b-ae567275c108) 3,018万円\n- [県議会議員選挙費](/tochigi/tochigi/projects/1bd8c8eb-2d7e-52bc-8525-5d1058a38d77) 2,132万円\n- [選挙管理委員会運営費](/tochigi/tochigi/projects/306d7a66-3383-557c-8f0f-112f3ee20387) 804万円\n- [選挙啓発費](/tochigi/tochigi/projects/d7cb046f-db00-5ffd-85d4-272d22e0ac2a) 25万円",
      "source": "R8年度 当初予算書（一般会計・選挙費）",
      "follow": [
        "yosan",
        "投票率はどのくらい？"
      ]
    },
    {
      "id": "yosan",
      "q": "予算って、誰がどうやって決めるの？",
      "answer": "市の予算は、**市長が案をつくり、市議会が審議して議決する**と決まります。年度は4月から翌年の3月までです。\n\n年度の途中で足りなくなったり、新しい支出が要ったりしたときは補正予算を組み、これも市議会の議決が要ります。使った結果は決算にまとめ、監査委員の審査を受けたあと市議会が認定します。栃木市のR8年度の一般会計の当初予算は 770億円 です。",
      "source": "地方自治法の定めと、栃木市のR8年度 当初予算書",
      "follow": [
        "市議会ではどんな議論があった？"
      ]
    }
  ]
}
