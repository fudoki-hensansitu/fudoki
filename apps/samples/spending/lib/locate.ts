const REVERSE_GEOCODER = 'https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress'

export class LocateError extends Error {
  constructor(message: string, readonly denied = false) {
    super(message)
  }
}

const position = () =>
  new Promise<GeolocationPosition>((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new LocateError('このブラウザでは現在地を使えません'))
    navigator.geolocation.getCurrentPosition(resolve, (e) => reject(e.code === e.PERMISSION_DENIED ? new LocateError('位置情報の利用が許可されていません', true) : new LocateError('現在地を取得できませんでした')), { timeout: 10_000, maximumAge: 600_000 })
  })

export async function locateMunicipality(): Promise<string> {
  const { coords } = await position()
  const res = await fetch(`${REVERSE_GEOCODER}?lat=${coords.latitude}&lon=${coords.longitude}`).catch(() => null)
  const code = res?.ok ? ((await res.json()) as { results?: { muniCd?: string } }).results?.muniCd : undefined
  if (!code || !/^\d{5}$/.test(code)) throw new LocateError('現在地の市区町村がわかりませんでした')
  return code
}
