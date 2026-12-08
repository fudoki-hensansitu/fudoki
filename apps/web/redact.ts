const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const PHONE = /(?:\+81[-\s]?(?:\(0\))?|\(?(?<!\d)0)\d{1,4}\)?[-\s]?\(?\d{1,4}\)?[-\s]?\d{3,4}(?!\d)/g

export function redact(text: string): string {
  return text.replace(/[０-９Ａ-Ｚａ-ｚ＋－（）＠．＿]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(EMAIL, '[メール]').replace(PHONE, (m) => (m.replace(/\D/g, '').length >= 10 ? '[電話番号]' : m))
}
