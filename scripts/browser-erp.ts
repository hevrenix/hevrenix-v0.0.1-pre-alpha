import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { serve } from '@hono/node-server'
import { chromium } from '@playwright/test'
import next from 'next'
import assert from 'node:assert/strict'
import { app } from '../server/app'
import { makeWorkbook } from '../lib/excel'
import { catalogColumns,priceColumns } from '../lib/product-import'
import { sql } from '../server/db/client'
import { hashPassword } from '../server/lib/auth'
import { checkWorkflows } from './browser-workflows'

async function main() {
  assert(process.env.ERP_TEST_RUN && process.env.DATABASE_URL?.startsWith('postgres://erp_test:'))
  const api = serve({fetch:app.fetch, hostname:'127.0.0.1',port:0})
  await once(api,'listening')
  const address = api.address()
  assert(address && typeof address !== 'string')
  process.env.API_PROXY_TARGET = 'http://127.0.0.1:' + address.port + '/api'
  const web = next({dev:false})
  await web.prepare()
  const server = createServer(web.getRequestHandler()).listen(0,'127.0.0.1')
  await once(server,'listening')
  const bound = server.address()
  assert(bound && typeof bound !== 'string')
  process.env.APP_ORIGIN = 'http://127.0.0.1:' + bound.port
  const browser = process.argv[2]?.startsWith('playwright-') ? null : await chromium.launch()
  try {
    if (!browser) {
      const runner = spawn(process.execPath, [
        require.resolve('@playwright/test/cli'), 'test', '--workers=1',
        '--shard=' + process.argv[2].split('-')[1] + '/2',
        '--output', join(process.env.ERP_TEST_RUN, 'playwright'),
      ], {
        stdio: 'inherit', windowsHide: true,
        env: { ...process.env, PLAYWRIGHT_BASE_URL: process.env.APP_ORIGIN },
      })
      const [status] = await once(runner, 'exit')
      assert.equal(status, 0, 'Playwright test suite failed')
      return
    }
    const context = await browser.newContext({ viewport:{width:1400,height:920} })
    const throttled: string[] = []
    context.on('response', response => {
      if (response.status() === 429) throttled.push(new URL(response.url()).pathname)
    })
    const page = await context.newPage()
    if(process.argv[2]==='staff'){
      let invoice=''
      for(const [role,title] of [['counter','Tezgahtar'],['cashier','Kasiyer'],['warehouse','Depo personeli']]){
        const desk=await browser.newPage({viewport:{width:390,height:844}})
        desk.setDefaultTimeout(9000)
        desk.on('dialog',d=>d.accept())
        await desk.goto('http://127.0.0.1:'+bound.port+'/login')
        await desk.getByLabel('E-posta').fill(role+'@example.test')
        await desk.getByLabel('Şifre').fill('Local test only 4321')
        await desk.getByRole('button',{name:'Giriş yap'}).click()
        await desk.getByRole('heading',{name:title,exact:true}).waitFor()
        assert.equal(await desk.getByRole('link',{name:'Muhasebe'}).count(),0)
        if(role==='counter'){
          await desk.getByLabel('Müşteri').selectOption({index:1})
          await desk.getByLabel('Ara',{exact:true}).fill('UI-100')
          await desk.getByLabel('UI-100 ekle').click()
          await desk.getByRole('button',{name:'Satışı onayla'}).click()
          const receipt=await desk.getByText(/Satış kaydedildi/).innerText()
          invoice=receipt.split(' · ')[0]
          assert(invoice.startsWith('FT'))
        }else{
          await desk.getByLabel('Ara',{exact:true}).fill(invoice)
          const form=desk.locator('form').filter({hasText:invoice})
          if(role==='cashier'){
            await form.getByLabel('TL kasası').selectOption({index:1})
            await form.getByLabel('Tahsilat tutarı').fill('10,50')
            await form.getByRole('button',{name:'Tahsilatı kaydet'}).click()
            await desk.getByText(/İşlem kaydedildi/).waitFor()
            await form.getByText(/40,80/).waitFor()
          }else{
            await form.getByLabel('İşlem notu').fill('Test sevk')
            await form.getByRole('button',{name:'Sevk et'}).click()
            await form.getByRole('button',{name:'Teslim edildi'}).waitFor()
            await form.getByLabel('İşlem notu').fill('Test teslim')
            await form.getByRole('button',{name:'Teslim edildi'}).click()
            await form.waitFor({state:'hidden'})
          }
        }
        assert(await desk.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
        await desk.getByRole('button',{name:'Çıkış yap'}).click()
        await desk.waitForURL('**/login')
        await desk.close()
      }
      console.log('Mobile staff sale, partial payment, shipment and delivery OK')
      page.setDefaultTimeout(10000)
      page.on('dialog',d=>d.accept())
      await page.goto('http://127.0.0.1:'+bound.port+'/login')
      await page.getByLabel('E-posta').fill('warranty@example.test')
      await page.getByLabel('Şifre').fill('Local test only 4321')
      await page.getByRole('button',{name:'Giriş yap'}).click()
      await page.getByRole('link',{name:'Toptan Satış',exact:true}).first().click()
      await page.getByLabel('Toptan satış belgesi').selectOption(invoice)
      await page.getByText(/Garanti ve hasarlı iade · 0 açık/).click()
      await page.getByLabel('Hasarlı ürün',{exact:true}).selectOption({index:1})
      await page.getByLabel(/Seri no \(isteğe bağlı\)/).fill('GAR-100')
      await page.getByLabel('Garanti açıklaması').fill('Sızıntı kontrolü')
      await page.getByRole('button',{name:'İncelemeye al'}).click()
      await page.getByLabel('İnceleme kararı').selectOption('supplier')
      await page.getByLabel('Garanti açıklaması').fill('Servis takip 123')
      await page.getByRole('button',{name:'Kararı kaydet'}).click()
      await page.getByText('Tedarikçi · Servis takip 123').waitFor()
      await page.getByLabel('İnceleme kararı').selectOption('return')
      await page.getByText(/Para iadesi 10,50.*Stok girişi yok/).waitFor()
      await page.getByLabel('Hasarlı iade hesabı').selectOption({index:1})
      await page.getByLabel('Garanti açıklaması').fill('Arıza onaylandı')
      await page.getByRole('button',{name:'Kararı kaydet'}).click()
      await page.getByText(/Hasarlı, stok girişi yok/).waitFor()
      const [result]=await sql`select wholesale from invoices where id=${invoice}`
      assert.equal(result.wholesale.gross,0)
      assert.equal(result.wholesale.received,0)
      assert.deepEqual(Object.values(result.wholesale.damaged),[1])
      console.log('Browser warranty intake, supplier and damaged return OK')
      await page.locator('#buyer').selectOption({index:1})
      await page.getByRole('button',{name:'Araç bul',exact:true}).click()
      await page.getByRole('button',{name:'Yeni araç',exact:true}).click()
      for(const [key,value] of [['Plaka','35 DEN 789'],['Marka','Deneme'],['Model','Mobil'],['Model yılı','2018'],['Motor','1.6']]){
        await page.getByLabel(key,{exact:true}).filter({visible:true}).first().fill(value)
      }
      await page.getByRole('button',{name:'Aracı kaydet'}).click()
      await page.getByText(/Onaylı satış bu araca bağlanacak/).waitFor()
      await page.getByLabel('Ürün ara').fill('UI-100')
      await page.locator('section button[aria-label$=" ekle"]:enabled').first().click()
      await page.getByRole('button',{name:'Toptan satışı onayla'}).click()
      await page.getByText('Satış kaydedildi.',{exact:true}).or(page.getByText(/Satış onaylandı/)).first().waitFor()
      await page.reload()
      await page.getByRole('button',{name:'Araç bul',exact:true}).click()
      await page.getByLabel('Plaka veya şasi ara').fill('35-den-789')
      await page.getByRole('button',{name:/35DEN789/}).click()
      await page.getByText('Araç geçmişi · 1 satış').waitFor()
      await page.getByText(/UI-100.*OEM 0001/).waitFor()
      console.log('Vehicle registration and part history after reload OK')
      return
    }
    page.setDefaultTimeout(9000)
    page.on('pageerror', error => console.error(error.message))
    if (process.argv[2] === 'documents') {
      // A successful quotation or warehouse refresh must not mask an earlier purchase list failure.
      await page.route('**/api/purchase-orders?*', route =>
        route.fulfill({ status: 503, json: { error: 'Beklenmeyen kesinti' } }), { times: 1 })
    }
    const landing = await page.goto('http://127.0.0.1:' + bound.port + '/login')
    assert.equal(landing?.headers()['x-frame-options'],'DENY')
    assert.equal(landing?.headers()['x-content-type-options'],'nosniff')
    await page.getByLabel('E-posta').fill('admin@demo.com')
    await page.getByLabel('Şifre').fill('demo123')
    const login = page.waitForResponse(response => response.url().endsWith('/api/auth/login'))
    await page.getByRole('button',{name:'Giriş yap'}).click()
    assert.equal((await login).status(),200,'Login HTTP status')
    await page.getByRole('heading',{name:'Genel Bakış'}).waitFor()
    if(process.argv[2]==='reorder'){
      await sql`update products set reorder_point=10 where sku='UI-100'`
      await page.getByRole('link',{name:'Satın Alma',exact:true}).first().click()
      await page.getByRole('link',{name:'Satın alma önerileri'}).click()
      await page.getByLabel('Parça ara').fill('UI-100')
      await page.getByLabel('UI-100 seç').check()
      await page.getByRole('button',{name:'Sipariş hazırla'}).click()
      assert.equal(await page.getByLabel('Miktar',{exact:true}).inputValue(),'5')
      assert.equal(await page.getByLabel('Birim fiyat (₺)').inputValue(),'27')
      await sql`update products set reorder_point=2 where sku='UI-100'`
      console.log('Purchase suggestion to editable order OK')
      await page.getByRole('button',{name:'Geri dön'}).click()
      await page.getByRole('link',{name:'Raporlar',exact:true}).first().click()
      const [leg]=await sql`select id,created_at from stock_movements where product_id=(select id from products where sku='UI-100') limit 1`
      await sql`update stock_movements set created_at=now()-interval '70 days' where id=${leg.id}`
      await page.getByRole('link',{name:'Satılmayan parçalar'}).click()
      await page.getByRole('button',{name:'60+ gün'}).click()
      await page.getByLabel('Parça ara').fill('UI-100')
      await page.getByRole('button',{name:'Ara',exact:true}).click()
      await page.getByRole('row').filter({hasText:'UI-100'}).getByText('Hiç satılmadı').waitFor()
      await page.getByRole('button',{name:'90+ gün'}).click()
      await page.getByText('Bu sayfada eşleşen parça yok.').waitFor()
      await sql`update stock_movements set created_at=${leg.created_at} where id=${leg.id}`
      console.log('Idle stock search and age filters OK')
      return
    }
    if(process.argv[2]==='retail'){
      await page.getByRole('link',{name:'Hızlı Satış',exact:true}).first().click()
      const scanner=page.getByLabel('Barkod veya stok kodu')
      await scanner.waitFor()
      await page.keyboard.press('F2')
      await scanner.fill('000123456')
      await scanner.press('Enter')
      const qty=page.getByLabel('UI-100 miktarı')
      await qty.waitFor()
      await page.getByRole('button',{name:'Beklet',exact:true}).click()
      await page.getByText(/Sepet boş/).waitFor()
      await scanner.fill('0001')
      await page.getByRole('button',{name:/UI-100/}).waitFor()
      await page.getByRole('button',{name:/Perakende müşteri.*51,30/}).click()
      await qty.waitFor()
      await page.getByRole('button',{name:'Artır'}).click()
      assert.equal(await qty.inputValue(),'2')
      await page.getByRole('button',{name:'Azalt'}).click()
      const account=page.getByLabel('Tahsilat hesabı')
      const [wallet]=await sql`select id from finance_accounts where type='cash' and active and currency='TRY'
        and tenant_id=(select tenant_id from products where sku='UI-100') limit 1`
      await account.selectOption(wallet.id)
      const tender=page.getByLabel('Alınan nakit (TL)')
      await tender.fill('50')
      await page.getByText(/Eksik tutar/).waitFor()
      assert(await page.getByRole('button',{name:'Tahsilatı kaydet'}).isDisabled())
      await tender.fill('100')
      await page.getByText('48,70 ₺',{exact:true}).waitFor()
      await page.setViewportSize({width:390,height:844})
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      page.once('dialog',d=>d.accept())
      await page.keyboard.press('F9')
      const receipt=page.getByRole('link',{name:/Faturayı aç ·/})
      const id=(await receipt.innerText()).split(' · ')[1]
      const [saved]=await sql`select amount,finance_account_id from transactions where related_doc_id=${id}`
      assert.equal(Number(saved.amount),51.30)
      assert.equal(saved.finance_account_id,wallet.id)
      assert.deepEqual(throttled,[])
      console.log('Retail barcode, OEM, parked basket, mobile change and payment OK')
      return
    }
    if (process.argv[2]) {
      await checkWorkflows(page, process.argv[2])
      assert.deepEqual(throttled, [], 'Workflow should stay within request limits')
      return
    }
    const nav = (name:string) => page.getByRole('link',{name,exact:true}).first().click()
    await nav('Ürünler')
    await page.getByRole('button',{name:'İçe aktar'}).click()
    const file = await makeWorkbook([{title:'Ürünler',headers:catalogColumns,rows:[['UI-100','Yeni ürün testi','000123456','Adet',25,40,20,2,'Marka','M1','0001; ABC','B-21','G']]}])
    await page.getByLabel('Ürün dosyası').setInputFiles({ name:'urunler.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(file) })
    await page.getByText('1 ürünü ekle',{exact:true}).click()
    await page.getByText('1 ürün eklendi.',{exact:true}).first().waitFor()
    await page.getByRole('button',{name:'İçe aktar'}).click()
    await page.getByRole('button',{name:'Fiyat güncelle',exact:true}).click()
    const prices=await makeWorkbook([{title:'Fiyatlar',headers:priceColumns,rows:[['UI-100',27,42.75]]}])
    await page.getByLabel('Fiyat dosyası').setInputFiles({name:'fiyat.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(prices)})
    await page.getByText('1 fiyatı güncelle',{exact:true}).click()
    await page.getByText('1 ürünün fiyatı güncellendi.',{exact:true}).first().waitFor()
    const [updated]=await sql`select sale_price,part from products where sku='UI-100'`
    assert.equal(Number(updated.sale_price),42.75)
    assert.deepEqual(updated.part.oem,['0001','ABC'])
    const downloaded = page.waitForEvent('download')
    await page.getByRole('button',{name:'Excel indir'}).click()
    assert.equal((await downloaded).suggestedFilename(),'urunler.xlsx')
    await page.getByRole('button',{name:'Etiket yazdır'}).click()
    const labels=page.getByRole('dialog',{name:'Barkod ve raf etiketleri'})
    await labels.getByLabel('Etiket için ürün ara').fill('UI-100')
    await labels.getByLabel('UI-100 seç').check()
    await labels.getByLabel('UI-100 etiket adedi').fill('2')
    await labels.getByLabel('Raf etiketi').check()
    await labels.getByLabel('Başlangıç gözü').selectOption({label:'24'})
    await labels.getByText('2 etiket · 2 sayfa',{exact:true}).waitFor()
    const preview=labels.getByRole('img',{name:'Etiket 000123456'})
    await preview.waitFor()
    assert.match(await preview.textContent()??'',/RAF B-21.*51,30.*000123456/)
    const frame=labels.locator('iframe')
    await frame.evaluate((el:HTMLIFrameElement)=>{
      el.contentWindow!.print=()=>el.setAttribute('data-printed','true')
    })
    const print=async(expected:number[])=>{
      await labels.getByRole('button',{name:'Yazdır',exact:true}).click()
      assert.equal(await frame.getAttribute('data-printed'),'true')
      const doc=await frame.evaluate((el:HTMLIFrameElement)=>el.contentDocument!.documentElement.outerHTML)
      const paper=await context.newPage()
      await paper.setContent(doc)
      assert.deepEqual(await paper.locator('section').evaluateAll(nodes=>nodes.map(n=>n.children.length)),expected)
      assert.equal(await paper.locator('section > div > svg').count(),2)
      const bytes=await paper.pdf({preferCSSPageSize:true})
      assert.equal(bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length,2)
      await paper.close()
    }
    await print([24,1])
    await labels.getByLabel('Kâğıt düzeni').selectOption('roll')
    await labels.getByLabel('Fiyat göster').uncheck()
    await labels.getByLabel('SKU kullan').check()
    await print([1,1])
    await page.keyboard.press('Escape')
    await labels.waitFor({state:'hidden'})
    console.log('Label preview, A4 offset, thermal roll and PDF page counts OK')
    await nav('Stok')
    await page.getByText('Barkod okut',{exact:true}).click()
    const code = page.getByLabel('Barkod',{exact:true})
    await code.fill('000123456')
    await code.press('Enter')
    await page.getByLabel('Miktar',{exact:true}).fill('5,0001')
    await page.getByText('Girişi kaydet',{exact:true}).click()
    await page.getByRole('alert').filter({hasText:'üç ondalık'}).waitFor()
    await page.getByLabel('Miktar',{exact:true}).fill('5,00')
    await page.getByText('Girişi kaydet',{exact:true}).click()
    await page.getByRole('dialog').waitFor({state:'hidden'})
    const [row] = await sql`select sum(m.qty) qty from stock_movements m join products p on p.id=m.product_id where p.sku='UI-100'`
    assert.equal(Number(row.qty),5)
    await nav('Raporlar')
    await page.getByRole('tab',{name:'Kâr / zarar'}).click()
    await page.getByText('Tahmini faaliyet sonucu',{exact:true}).waitFor()
    await page.getByRole('tab',{name:'Nakit akışı'}).click()
    await page.getByText('Günlük nakit akışı',{exact:true}).waitFor()
    console.log('Browser + PostgreSQL: login, Excel, barcode, reports OK')
    const mismatch = await page.request.get(process.env.APP_ORIGIN + '/api/products', {
      headers:{ 'X-Tenant-Id': 'other-tenant' },
    })
    assert.equal(mismatch.status(),403,'Proxy must preserve tenant checks')
    await page.getByRole('button',{name:/Mehmet Adakan/}).click()
    await page.getByRole('menuitem',{name:/Cikis Yap|Çıkış Yap/i}).click()
    await page.waitForURL('**/login')
    await page.getByLabel('E-posta').fill('satis@demo.com')
    await page.getByLabel('Şifre').fill('Isolated-<b>&test</b>-2026')
    const salesLogin = page.waitForResponse(response => response.url().endsWith('/api/auth/login'))
    await page.getByRole('button',{name:'Giriş yap'}).click()
    assert.equal((await salesLogin).status(),200,'Sales login with special characters')
    await page.getByRole('heading',{name:'Genel Bakış'}).waitFor()
    await page.getByRole('button',{name:/Satis Temsilcisi/}).waitFor()
    assert.equal(await page.getByText('Mehmet Adakan',{exact:true}).count(),0)
    await nav('Ürünler')
    await page.getByRole('heading',{name:'Ürünler',exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:'İçe aktar'}).count(),0)
    assert.equal(await page.locator('a[href="/urunler/yeni"]').count(),0)
    await nav('Stok')
    await page.getByRole('heading',{name:'Stok',exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:'Yeni depo'}).count(),0)
    await page.goto(process.env.APP_ORIGIN + '/faturalar/yeni')
    await page.getByText('Bu işlem için yönetici yetkisi gerekiyor.',{exact:true}).waitFor()
    assert.equal(await page.locator('a[href="/faturalar/yeni"]').count(),0)
    console.log('Browser + PostgreSQL: tenant header, account switch and sales permissions OK')
    await nav('Ürünler')
    await page.getByRole('searchbox', {name:'Ürün ara'}).fill('UI-100')
    await page.getByText('UI-100',{exact:true}).waitFor()
    const otherPassword = 'Separate-company-test-2026'
    await sql`update users set password_hash=${await hashPassword(otherPassword)} where email='other@example.org'`
    const second = await context.newPage()
    second.setDefaultTimeout(9000)
    await second.goto(process.env.APP_ORIGIN + '/')
    await second.getByRole('button',{name:/Satis Temsilcisi/}).click()
    await second.getByRole('menuitem',{name:/Cikis Yap|Çıkış Yap/i}).click()
    await Promise.all([page.waitForURL('**/login'), second.waitForURL('**/login')])
    assert.equal(await page.getByText('UI-100',{exact:true}).count(),0)
    await second.getByLabel('İşletme kodu').fill('other')
    await second.getByLabel('E-posta').fill('other@example.org')
    await second.getByLabel('Şifre').fill(otherPassword)
    await second.getByRole('button',{name:'Giriş yap'}).click()
    await page.getByRole('button',{name:/Other/}).waitFor()
    await nav('Ürünler')
    await page.getByRole('heading',{name:'Ürünler',exact:true}).waitFor()
    assert.equal(await page.getByText('UI-100',{exact:true}).count(),0)
    const settings = await page.request.put(process.env.APP_ORIGIN + '/api/settings', {
      data:{name:'Other company'},
    })
    assert.equal(settings.status(),200)
    const [original] = await sql`select s.name from company_settings s join tenants t on t.id=s.tenant_id where t.slug='demo'`
    assert.notEqual(original.name, 'Other company')
    assert.equal((await (await page.request.get(process.env.APP_ORIGIN + '/api/settings')).json()).data.name,'Other company')
    console.log('Browser + PostgreSQL: cross-tab logout, tenant data and company settings isolation OK')
    await page.route('**/api/auth/logout', route => route.fulfill({status:503, json:{error:'Unavailable'}}))
    await page.getByRole('button',{name:/Other/}).click()
    await page.getByRole('menuitem',{name:/Cikis Yap|Çıkış Yap/i}).click()
    const retry = page.getByRole('button',{name:'Çıkışı tekrar dene'})
    await retry.waitFor()
    await second.getByRole('button',{name:'Çıkışı tekrar dene'}).waitFor()
    await page.reload()
    await retry.waitFor()
    await page.unroute('**/api/auth/logout')
    const loginReload = page.waitForEvent('framenavigated', frame => frame === page.mainFrame() && frame.url().endsWith('/login'))
    const signedOut = page.waitForResponse(response => response.url().endsWith('/api/auth/me'))
    await retry.click()
    await loginReload
    assert.equal((await signedOut).status(),401)
    await retry.waitFor({state:'hidden'})
    assert.equal((await page.request.get(process.env.APP_ORIGIN + '/api/auth/me')).status(),401)
    await second.close()
    await page.getByLabel('İşletme kodu').fill('other')
    await page.getByLabel('E-posta').fill('other@example.org')
    await page.getByLabel('Şifre').fill(otherPassword)
    const signedIn = page.waitForResponse(response => response.url().endsWith('/api/auth/login'))
    await page.getByRole('button',{name:'Giriş yap'}).click()
    assert.equal((await signedIn).status(),200)
    await page.getByRole('heading',{name:'Genel Bakış'}).waitFor()
    // The application stores UTC dates in a timestamp without time zone.
    const ended = await sql`update refresh_tokens set expires_at=timezone('UTC',now()) - interval '1 minute'
      where not revoked and user_id in (select id from users where email='other@example.org')
      returning extract(epoch from expires_at) as expiry`
    assert.equal(ended.length,1)
    assert(Number(ended[0].expiry) * 1000 < Date.now())
    const expired = page.waitForResponse(response => response.url().endsWith('/api/auth/me'))
    await page.reload()
    assert.equal((await expired).status(),401, 'Expired sessions must fail validation')
    await page.waitForURL('**/login')
    await page.getByRole('heading',{name:'Oturum aç'}).waitFor()
    assert.equal(await page.getByRole('button',{name:/Other/}).count(),0)
    assert.deepEqual(throttled, [], 'Normal browser use should not exhaust any request limit')
    console.log('Browser + PostgreSQL: failed logout recovery and expired session OK')
  } finally {
    await browser?.close()
    server.close()
    api.close()
    await web.close()
  }
}
main().then(() => process.exit(0)).catch(error => { console.error(error.message); process.exit(1) })
