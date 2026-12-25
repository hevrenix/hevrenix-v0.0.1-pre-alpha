import assert from 'node:assert/strict'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { TOTP } from 'otpauth'
import { sql } from '../server/db/client'

export async function checkWorkflows(page: Page, scenario: string) {
  const nav = (name: string) => page.getByRole('link', {name, exact: true}).first().click()
  const button = (name: string) => page.getByRole('button', {name, exact: true})
  const dialog = page.getByRole('dialog')
  async function checkLayout(name: string) {
    const preview = process.env.ERP_TEST_SCREENSHOTS
    if (preview) await page.locator('[data-sonner-toast]').first().waitFor({state:'hidden'})
    for (const width of [390, 1400]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 920 })
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      assert(overflow <= 1, name + ' overflows at ' + width + 'px by ' + overflow + 'px')
      if (name === 'stok') {
        const links = page.locator('[data-slot="card"] a[href^="/urunler/"]')
        assert(await links.count(), 'Stock cards should be available')
        const clipped = await links.evaluateAll(rows => rows.some(row => {
          const card = row.closest('[data-slot="card"]')!.getBoundingClientRect()
          const bounds = row.getBoundingClientRect()
          return bounds.left < card.left || bounds.right > card.right || row.scrollWidth > row.clientWidth + 1
        }))
        assert(!clipped, 'Stock cards are clipped at ' + width + 'px')
        if (width === 390) {
          const select = page.getByLabel('Stok durumu', {exact:true})
          const visible = await links.count()
          await select.selectOption('critical')
          await links.nth(visible - 1).waitFor({state:'hidden'})
          assert(await links.count() > 0 && await links.count() < visible)
          await select.selectOption('all')
          await links.nth(visible - 1).waitFor()
        }
      }
      if (preview) await page.screenshot({ path:join(preview, name + '-' + width + '.png'), animations:'disabled' })
    }
  }
  const save = async (name = 'Kaydet') => {
    await dialog.getByRole('button', {name, exact: true}).click()
    await dialog.waitFor({state:'hidden'})
  }

  if (scenario === 'documents') {
    const [product] = await sql`select id from products where sku='INV-001'`
    await nav('Teklifler')
    await page.locator('a[href="/teklifler/yeni"]').first().click()
    assert.equal(await page.locator('#quotation-customer').inputValue(), '')
    await page.getByLabel('Müşteri',{exact:true}).fill('cari-001')
    const line = page.getByLabel('Ürün / Hizmet').first()
    await line.fill('Depo test ürünü')
    await page.getByText(/Birden fazla ürün var/).waitFor()
    await line.fill('inv-001')
    assert.equal(await page.getByLabel('Birim fiyat (₺)').inputValue(), '12')
    await line.press('Enter')
    assert(await page.getByLabel('Miktar').evaluate(input => input === document.activeElement), 'Scanner Enter should focus quantity')
    await page.getByLabel('Miktar').fill('1,25')
    await checkLayout('teklif')
    await button('Taslağı kaydet').click()
    await button('Düzenle').click()
    await page.getByLabel('Miktar').fill('1,5')
    await button('Taslağı kaydet').click()
    await button('Faturaya çevir').click()
    await button('Kopyasını oluştur').waitFor()
    const invoiceId = new URL(page.url()).pathname.split('/').at(-1)!
    const [invoice] = await sql`select i.current_account_id, l.product_id, l.quantity from invoices i
      join invoice_lines l on l.invoice_id=i.id where i.id=${invoiceId}`
    assert.deepEqual([invoice.current_account_id, invoice.product_id, Number(invoice.quantity)], ['CARI-001', product.id, 1.5])
    await nav('Stok')
    await button('Yeni depo').click()
    await dialog.getByLabel('Depo adı').fill('İkinci şube')
    await save('Depoyu kaydet')
    const [warehouse] = await sql`select id from warehouses where name='İkinci şube'`
    assert(warehouse)
    await nav('Satın Alma')
    await page.getByText('Siparişler yüklenemedi.', {exact:false}).first().waitFor()
    await button('Tekrar dene').first().click()
    await nav('SPA-2024-0001')
    await button('Siparişi iptal et').click()
    await save('Vazgeç')
    await button('Siparişi iptal et').click()
    await save('İptali onayla')
    await page.getByText('İptal edildi', {exact:true}).first().waitFor()
    assert.equal(await button('Teslimi kaydet').count(), 0)
    assert.equal(await button('Siparişi iptal et').count(), 0)
    await nav('Yeni sipariş')
    assert.equal(await page.getByLabel('Tedarikçi',{exact:true}).inputValue(), '')
    await page.getByLabel('Tedarikçi',{exact:true}).fill('CARI-005')
    await page.getByLabel('Teslim deposu').selectOption(warehouse.id)
    await line.fill('INV-001')
    assert.equal(await page.getByLabel('Birim fiyat (₺)').inputValue(), '8.75')
    await page.getByLabel('Miktar').fill('3,5')
    await button('Satır ekle').click()
    assert.equal(await page.getByLabel('Ürün / Hizmet').count(), 2)
    await button('2. satırı sil').click()
    await checkLayout('siparis')
    await button('Siparişi kaydet').click()
    await page.getByLabel('Toplam teslim alınan').fill('1,25')
    const orderId = new URL(page.url()).pathname.split('/').at(-1)!
    await button('Teslimi kaydet').click()
    await page.getByText('Kısmi teslim', {exact:true}).first().waitFor()
    assert.equal(await button('Siparişi iptal et').count(), 0)
    const movements = () => sql`select id,qty,product_id,warehouse_id from stock_movements
      where related_doc_type='purchase_order' and related_doc_id=${orderId} order by created_at,id`
    const first = await movements()
    assert.equal(first.length,1)
    assert.deepEqual([first[0].product_id,first[0].warehouse_id,Number(first[0].qty)], [product.id,warehouse.id,1.25])
    await button('Kalanları doldur').click()
    await button('Teslimi kaydet').click()
    await page.getByText('Teslim alındı', {exact:true}).first().waitFor()
    const received = await movements()
    assert.equal(received.length,2)
    assert.deepEqual(received[0], first[0])
    assert.equal(Number(received[1].qty),2.25)
    const [order] = await sql`select current_account_id from purchase_orders where id=${orderId}`
    assert.equal(order.current_account_id,'CARI-005')
    await nav('Sipariş listesi')
    await page.getByRole('searchbox', {name:'Sipariş ara'}).fill(orderId)
    await page.getByLabel('Sipariş durumu').selectOption('received')
    const download = page.waitForEvent('download')
    await button('Excel indir').click()
    const file = await download
    assert.equal(file.suggestedFilename(), 'satin-alma.xlsx')
    const { Workbook } = (await import('exceljs')).default
    const workbook = new Workbook()
    await workbook.xlsx.readFile(await file.path())
    const [summary, lines] = workbook.worksheets
    assert.equal(summary.rowCount, 2)
    assert.equal(summary.getCell('A2').value, orderId)
    assert.equal(lines.rowCount, 2)
    assert.equal(lines.getCell('B2').value, 'INV-001')
    assert.equal(lines.getCell('E2').value, 3.5)
    assert.equal(lines.getCell('F2').value, 0)
    await nav('Stok')
    await page.getByText('3,5 kg', {exact:true}).first().waitFor()
    await checkLayout('stok')
    console.log('Browser + PostgreSQL: warehouses, quote conversion, cancellation, partial receipts and filtered purchase workbook OK')
    return
  }
  if (scenario === 'sales') {
    await nav('Kasa & Banka')
    await button('Yeni hesap').click()
    await dialog.getByLabel('Hesap adı').fill('Şube kasası')
    await save('Hesabı kaydet')
    await button('Gelir ekle').click()
    const target = await dialog.getByLabel('Hesap', {exact:true}).inputValue()
    await dialog.getByLabel('Tutar').fill('1.250,50')
    await dialog.getByLabel('Açıklama').fill('Şube ilk satış')
    const renewals: number[] = []
    page.on('response', response => {
      if (response.url().endsWith('/api/auth/refresh')) renewals.push(response.status())
    })
    await page.context().clearCookies({name:'erp_token'})
    await save('İşlemi kaydet')
    assert.deepEqual(renewals, [200])
    await page.getByText('Şube ilk satış', {exact:true}).waitFor()
    const entries = await sql`select a.name, t.amount from transactions t join finance_accounts a on a.id=t.finance_account_id
      where a.id=${target} and t.description='Şube ilk satış'`
    assert.equal(entries.length,1)
    const [entry] = entries
    assert.equal(entry.name, 'Şube kasası')
    assert.equal(Number(entry.amount), 1250.50)
    await checkLayout('kasa')
    await nav('Faturalar')
    await nav('Yeni fatura')
    await page.getByLabel('Müşteri', {exact:true}).fill('CARI-001')
    await page.getByLabel('Ürün / Hizmet').fill('000123456')
    await page.getByLabel('Miktar').fill('1,5')
    // UI-100 was repriced through the Excel upload in browser-erp.ts.
    assert.equal(await page.getByLabel('Birim fiyat (₺)').inputValue(), '42.75')
    await checkLayout('fatura')
    await button('Taslağı kaydet').click()
    await button('Düzenle').waitFor()
    const invoiceId = new URL(page.url()).pathname.split('/').at(-1)!
    await button('Düzenle').click()
    await page.getByLabel('Miktar').fill('2')
    await button('Taslağı kaydet').click()
    await button('Kopyasını oluştur').click()
    assert.equal(await page.getByLabel('Miktar').inputValue(), '2')
    await button('Geri dön').click()
    await button('Faturayı iptal et').click()
    await save('Vazgeç')
    await button('Gönderildi olarak işaretle').click()
    await button('Tahsilat al').waitFor()
    await button('Takip görevi ekle').click()
    assert.equal(await dialog.locator('select[name="document"]').inputValue(), 'invoice:' + invoiceId)
    await save()
    const [task] = await sql`select related_id from tasks where related_type='invoice' and related_id=${invoiceId}`
    assert.equal(task.related_id, invoiceId)
    await button('Tahsilat al').click()
    assert(await button('Tahsilatı kaydet').isDisabled())
    await dialog.getByLabel('Tahsilat hesabı').selectOption(target)
    await save('Tahsilatı kaydet')
    const [payment] = await sql`select t.amount,t.finance_account_id,t.current_account_id,p.sku
      from transactions t join invoice_lines l on l.invoice_id=t.related_doc_id join products p on p.id=l.product_id
      where t.related_doc_id=${invoiceId}`
    assert.deepEqual([Number(payment.amount),payment.finance_account_id,payment.current_account_id,payment.sku],
      [102.60,target,'CARI-001','UI-100'])
    await nav('Görevler')
    await nav(invoiceId)
    await button('Kopyasını oluştur').waitFor()
    console.log('Browser + PostgreSQL: account, Turkish amount, barcode invoice edit, copy preview and selected payment account OK')
    return
  }
  if (scenario === 'crm') {
    await nav('Aday Müşteriler')
    await button('Yeni aday').click()
    await dialog.getByLabel('Ad soyad').fill('Şule Yıldırım')
    await dialog.getByLabel('Tutar (₺)').fill('2520,25')
    await save()
    await page.getByPlaceholder('Ad, şirket, telefon veya e-posta ara').fill('sule yildirim')
    await page.getByText('Şule Yıldırım', {exact:true}).waitFor()
    await nav('Anlaşmalar')
    await button('Yeni fırsat').click()
    await dialog.getByLabel('Fırsat adı').fill('Toplu sipariş')
    await dialog.getByLabel('Cari hesap').selectOption('CARI-001')
    await save()
    await nav('Satış panosu')
    await page.getByRole('button',{name:/Toplu sipariş/}).waitFor()
    await checkLayout('satis')
    await page.getByRole('button',{name:/Toplu sipariş/}).click()
    await dialog.getByLabel('Aşama').selectOption('won')
    await save()
    const [deal] = await sql`select stage,current_account_id from deals where title='Toplu sipariş'`
    assert.equal(deal.stage, 'won')
    assert.equal(deal.current_account_id, 'CARI-001')
    await nav('Görevler')
    await button('Yeni görev').click()
    await dialog.getByLabel('Görev adı').fill('Satış sonrası görüşme')
    await save()
    const row = page.locator('article').filter({hasText:'Satış sonrası görüşme'})
    await row.getByRole('button',{name:'Tamamla'}).click()
    await row.getByRole('button',{name:'Yeniden aç'}).click()
    await row.getByRole('button',{name:'Tamamla'}).waitFor()
    await row.getByRole('button',{name:'Görevi sil'}).click()
    await save('Sil')
    assert.equal(await row.count(),0)
    console.log('Browser + PostgreSQL: lead search, deal stage, task completion, reopen and deletion OK')
    await nav('Firmalar')
    await button('Yeni firma').click()
    await dialog.getByLabel('Firma adı').fill('Deneme şirketi')
    await save()
    const [company] = await sql`select id from companies where name='Deneme şirketi'`
    await nav('Müşteriler')
    await button('Yeni kişi').click()
    await dialog.getByLabel('Ad soyad').fill('Gül Öz')
    await dialog.getByRole('combobox', {name:'Firma'}).selectOption(company.id)
    await save()
    const [contact] = await sql`select company_id from contacts where name='Gül Öz'`
    assert.equal(contact.company_id,company.id)
    await button('Yeni müşteri').click()
    await dialog.getByLabel('Müşteri adı').fill('Şube müşterisi')
    await dialog.getByLabel('Kredi limiti (₺)').fill('2400,50')
    await save()
    await page.getByRole('article',{name:'Şube müşterisi'}).waitFor()
    const [customer] = await sql`select credit_limit from current_accounts where name='Şube müşterisi'`
    assert.equal(Number(customer.credit_limit),2400.50)
    await checkLayout('musteriler')
    console.log('Browser + PostgreSQL: directory company and contact link OK')
    return
  }
  assert.equal(scenario, 'security')
  const security = async () => {
    await nav('Ayarlar')
    await page.getByRole('tab',{name:'Güvenlik'}).click()
  }
  await security()
  await button('Kurulumu başlat').click()
  await dialog.getByLabel('Mevcut şifreniz').fill('demo123')
  await button('Devam et').click()
  await dialog.getByRole('img').waitFor()
  assert(await dialog.getByRole('img').evaluate(image => (image as HTMLImageElement).naturalWidth > 0))
  const secret = await dialog.locator('details code').textContent()
  assert(secret)
  await dialog.getByLabel('6 haneli doğrulama kodu').fill(new TOTP({secret}).generate())
  await button('Kodu doğrula').click()
  await button('Kodları kaydettim').waitFor()
  const codes = await dialog.locator('code').allTextContents()
  assert.equal(codes.length,8)
  await button('Kodları kaydettim').click()
  await page.getByRole('button',{name:/Mehmet Adakan/}).click()
  await page.getByRole('menuitem',{name:/Cikis Yap|Çıkış Yap/i}).click()
  await page.waitForURL('**/login')
  await page.getByLabel('E-posta').fill('admin@demo.com')
  await page.getByLabel('Şifre').fill('demo123')
  await button('Giriş yap').click()
  await page.getByLabel('Doğrulama kodu',{exact:true}).fill(codes[0])
  await button('Doğrula ve giriş yap').click()
  await page.getByRole('heading',{name:'Genel Bakış'}).waitFor()
  await security()
  await page.getByText('7 tek kullanımlık kurtarma kodunuz kaldı.').waitFor()
  await button('Doğrulamayı kapat').click()
  await dialog.getByLabel('Mevcut şifreniz').fill('demo123')
  await dialog.getByLabel('Doğrulama veya kurtarma kodu').fill(codes[1])
  await save('İki adımlı doğrulamayı kapat')
  await button('Kurulumu başlat').waitFor()
  console.log('Browser + PostgreSQL: QR enrollment, MFA login, one-time recovery and disable OK')
}
