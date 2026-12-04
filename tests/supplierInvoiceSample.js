import PDFDocument from 'pdfkit'

// Fictitious notes of suppliers, with made-up companies and values, in three of the ways a DANFE is laid out: the due date
// under its label, the values under the dates and each word of a label drawn apart.
const checkDigit = (digits) => {
  let sum = 0
  for (let index = digits.length - 1, weight = 2; index >= 0; index--) { sum += Number(digits[index]) * weight; weight = weight === 9 ? 2 : weight + 1 }
  const rest = sum % 11
  return rest < 2 ? 0 : 11 - rest
}
export function cnpj(root) {
  const digit = (text, first) => { let sum = 0, weight = first; for (const char of text) { sum += Number(char) * weight; weight = weight === 2 ? 9 : weight - 1 } const rest = sum % 11; return rest < 2 ? 0 : 11 - rest }
  const one = `${root}${digit(root, 5)}`
  return `${one}${digit(one, 6)}`
}
export const accessKeyFor = ({ state = '29', month = '2611', document, number }) => {
  const base = `${state}${month}${document}55001${String(number).padStart(9, '0')}1${'12345678'}`
  return `${base}${checkDigit(base)}`
}
const spaced = (key) => key.replace(/(\d{4})(?=\d)/g, '$1 ')

function pdf(build) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false }), parts = []
    doc.on('data', (part) => parts.push(part)); doc.on('end', () => resolve(Buffer.concat(parts)))
    const page = (draw) => { doc.addPage({ size: 'A4', margin: 0 }); draw((x, y, size, text) => doc.fontSize(size).text(text, x, 842 - y - size, { lineBreak: false }), doc) }
    build(page)
    doc.end()
  })
}

// `layout`: 'under' (dates and values in a small table), 'rows' (Venc. row over Valor row) or 'words' (label words apart).
export const supplierNote = ({ name = 'AÇOS EXEMPLO LTDA', key, number, issued = '24/11/2026', dues = [], products = '500,00', freight = '0,00', ipi = '0,00', discount = '0,00', total = '500,00', layout = 'under', slip = '' }) => pdf((page) => {
  page((at, doc) => {
    const words = (x, y, size, text) => { let left = x; for (const word of text.split(' ')) { at(left, y, size, word); left += doc.fontSize(size).widthOfString(word) + size * 0.6 } }
    const label = layout === 'words' ? words : at
    at(20, 814, 7, `RECEBEMOS DE ${name} OS PRODUTOS CONSTANTES DA NOTA FISCAL INDICADA AO LADO`)
    at(260, 755, 10, 'DANFE'); at(250, 745, 7, 'DOCUMENTO AUXILIAR DA'); at(250, 737, 7, 'NOTA FISCAL ELETRÔNICA')
    at(336, 730, 6, 'CHAVE DE ACESSO'); at(336, 720, 8, spaced(key)); at(250, 712, 8, `Nº. ${number}`)
    label(476, 633, 6, 'DATA DA EMISSÃO'); at(476, 624, 8, issued)
    label(20, 571, 6, layout === 'under' ? 'FATURA' : 'FATURA / DUPLICATA')
    if (layout === 'rows') dues.forEach(([date, value], index) => { const x = 10 + index * 85; at(x, 561, 6, 'Num.'); at(x + 60, 561, 6, `00${index + 1}`); at(x, 553, 6, 'Venc.'); at(x + 34, 553, 6, date); at(x, 546, 6, 'Valor'); at(x + 40, 546, 6, `R$ ${value}`) })
    else { at(22, 562, 6, 'Nº'); at(61, 562, 6, 'Venc.'); at(108, 562, 6, 'Valor'); dues.forEach(([date, value], index) => { const x = 22 + index * 140; at(x, 553, 7, String(index + 1)); at(x + 39, 553, 7, date); at(x + 84, 553, 7, value) }) }
    label(20, 538, 6, 'CÁLCULO DO IMPOSTO')
    label(23, 530, 6, 'BASE DE CÁLCULO DO ICMS'); label(134, 530, 6, 'VALOR DO ICMS'); label(471, 530, 6, 'VALOR TOTAL DOS PRODUTOS')
    at(60, 520, 8, '0,00'); at(180, 520, 8, '0,00'); at(540, 520, 8, products)
    label(23, 510, 6, 'VALOR DO FRETE'); label(116, 510, 6, 'VALOR DO SEGURO'); label(209, 510, 6, 'DESCONTO'); label(302, 510, 6, 'OUTRAS DESPESAS'); label(397, 510, 6, 'VALOR DO IPI'); label(490, 510, 6, 'VALOR TOTAL DA NOTA')
    at(80, 500, 8, freight); at(180, 500, 8, '0,00'); at(275, 500, 8, discount); at(365, 500, 8, '0,00'); at(455, 500, 8, ipi); at(545, 500, 8, total)
    at(18, 414, 6, 'DADOS DO PRODUTO'); at(21, 403, 6, 'CÓDIGO'); at(55, 403, 6, 'DESCRIÇÃO DO PRODUTO'); at(22, 390, 7, '981001'); at(55, 390, 7, 'DISCO DE CORTE EXEMPLO'); at(411, 390, 7, products)
  })
  if (slip) page((at) => { at(20, 791, 8, 'BANCO EXEMPLO'); at(20, 777, 8, 'RECIBO DO PAGADOR'); at(200, 300, 9, slip) })
})

export const blankPdf = (text = 'Comprovante qualquer') => pdf((page) => page((at) => at(40, 700, 12, text)))
