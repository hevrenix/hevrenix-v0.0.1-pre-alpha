import { columns, catalogColumns, priceColumns, priceFile, productImport } from './product-import'

export type Sheet = { title: string; headers: string[]; rows: (string | number)[][] }
export async function makeWorkbook(sheets: Sheet[]) {
  const { Workbook } = (await import('exceljs')).default
  const book = new Workbook()
  for (const { title, headers, rows } of sheets) {
    const sheet = book.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.addRow(headers)
    sheet.addRows(rows)
    sheet.autoFilter = { from: {row:1,column:1}, to:{row:1,column:headers.length} }
    headers.forEach((text,i) => {
      const col = sheet.getColumn(i+1)
      col.width = Math.min(48, Math.max(15, text.length + 6, ...rows.slice(0,200).map(row => String(row[i]).length + 3)))
      if (['SKU','Barkod','Üretici kodu','OEM','Raf','Muadil grubu'].includes(text)) col.numFmt = '@'
      if (/Maliyet|fiyat|Tutar|Toplam|tutar|KDV \(₺\)/.test(text)) col.numFmt = '#,##0.00'
    })
    sheet.getRow(1).height = 24
    sheet.getRow(1).eachCell(cell => {
      cell.font = { bold:true, color:{argb:'FFFFFFFF'} }
      cell.fill = { type:'pattern', pattern:'solid', fgColor:{argb:'FF08685F'} }
      cell.alignment = {vertical:'middle'}
    })
  }
  return book.xlsx.writeBuffer()
}

export async function downloadExcel(name: string, sheets: Sheet[]) {
  const blob = new Blob([new Uint8Array(await makeWorkbook(sheets))], { type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name + '.xlsx'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}

async function readRows(buffer: ArrayBuffer,headers:string[]) {
  if (buffer.byteLength > 3_000_000) throw new Error('Dosya en fazla 3 MB olabilir.')
  const { Workbook } = (await import('exceljs')).default
  const book = new Workbook()
  try { await book.xlsx.load(buffer) } catch { throw new Error('Excel dosyası açılamadı.') }
  const sheet = book.worksheets[0]
  if (!sheet || headers.some((title,i) => sheet.getCell(1,i+1).text.trim() !== title)) throw new Error('Başlıklar şablonla eşleşmiyor.')
  const extended=headers===columns&&sheet.columnCount>9&&sheet.getCell(1,10).text.trim()!=='Stok'
  if(extended&&catalogColumns.some((title,i)=>sheet.getCell(1,i+1).text.trim()!==title))
    throw new Error('Parça sütunları şablonla eşleşmiyor.')
  if (sheet.rowCount > 501) throw new Error('Tek dosyada en fazla 500 ürün ekleyin.')
  const rows: {values:(string|number)[];n:number}[] = []
  sheet.eachRow((row,n) => {
    if (n === 1) return
    const values = (extended?catalogColumns:headers).map((_,i) => {
      const value = row.getCell(i+1).value ?? ''
      if (typeof value !== 'string' && typeof value !== 'number') throw new Error('Satır ' + n + ' için formülsüz değer girin.')
      return value
    })
    if(values.every(v=>String(v).trim()==='')) return
    if(typeof values[0]!=='string') throw new Error('Satır '+n+' SKU değerini metin biçiminde girin.')
    rows.push({values,n})
  })
  return rows
}

export async function readPrices(buffer:ArrayBuffer) {
  const data=await readRows(buffer,priceColumns)
  const parsed=priceFile.safeParse(data.map(({values:[sku,costPrice,salePrice]})=>({sku,costPrice,salePrice})))
  if(!parsed.success) {
    const [i,k]=parsed.error.issues[0].path
    const field=k==='sku'?'SKU':k==='costPrice'?'Maliyet':'Satış fiyatı'
    throw new Error(typeof i==='number'?'Satır '+data[i].n+' · '+field+' geçersiz. Fiyatları en fazla iki ondalıklı sayı olarak girin. Satış fiyatı sıfırdan büyük olmalı.':'Fiyat satırı bulunamadı.')
  }
  return parsed.data
}

export async function readCatalog(buffer:ArrayBuffer) {
  const data=await readRows(buffer,columns)
  const rows=data.map(({values,n})=>{
    const [sku,name,barcode,unit,costPrice,salePrice,taxRate,reorderPoint,brand,makerCode,oem,shelf,group] = values
    if (typeof barcode === 'number') throw new Error('Satır ' + n + ' barkodunu metin biçiminde girin.')
    if(values.slice(9).some(v=>typeof v!=='string')) throw new Error('Satır '+n+' parça kodlarını ve rafı metin biçiminde girin.')
    return {sku,name,barcode,unit,costPrice,salePrice,taxRate,reorderPoint,brand,makerCode,shelf,group,
      oem:typeof oem==='string'?oem.split(';').map(v=>v.trim()).filter(Boolean):undefined}
  })
  const result = productImport.safeParse(rows)
  if (!result.success) {
    const [i,k] = result.error.issues[0].path
    throw new Error(typeof i === 'number' ? 'Satır ' + data[i].n + ' geçersiz veya tekrarlı (' + String(k) + ').' : 'Ürün satırı bulunamadı.')
  }
  return result.data
}
