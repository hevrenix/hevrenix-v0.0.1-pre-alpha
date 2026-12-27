import assert from 'node:assert/strict'
import { sql } from '../server/db/client'
import { app } from '../server/app'
import { remind } from '../server/lib/reminders'
import { makeWorkbook, readCatalog } from '../lib/excel'
import { columns } from '../lib/product-import'
import type { Source } from '../lib/accounting'

async function main() {
  assert(process.env.ERP_TEST_RUN && process.env.DATABASE_URL?.startsWith('postgres://erp_test:'))
  let token = ''
  async function call(path: string, body?: unknown, status = 200, method = body ? 'POST' : 'GET') {
    const response = await app.request('/api' + path, {
      method, headers:{'Content-Type':'application/json', Authorization:'Bearer ' + token},
      body: JSON.stringify(body),
    })
    const json = await response.json()
    assert.equal(response.status,status,path + ' ' + (json.error || response.status))
    return json.data
  }
  const admin = await call('/auth/login',{email:'admin@demo.com',password:'demo123',tenantSlug:'demo'})
  token = admin.token
  const adminToken = token
  await call('/users/'+admin.user.id,{role:'sales'},409,'PUT')
  await call('/users/'+admin.user.id,undefined,409,'DELETE')
  const login = await app.request('/api/auth/login', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({tenantSlug:'demo',email:'satis@demo.com',password:'demo123'}),
  })
  assert.equal(login.status,200)
  const refresh = login.headers.get('set-cookie')?.match(/erp_refresh_token=([^;]+)/)?.[1]
  assert(refresh)
  token = (await login.json()).data.token
  await call('/auth/me')
  await call('/finance/accounts', {},403)
  await call('/reports/sales-ledger', undefined, 403)
  await call('/journal', undefined, 403)
  await call('/instruments',undefined,403)
  await call('/personnel',undefined,403)
  await call('/reports/margins?from=2024-01-01&to=2024-12-31',undefined,403)
  await call('/invoices/counter', {}, 403)
    await call('/wholesale',undefined,403)
    await call('/wholesale',{},403)
  await call('/products', {},403)
  await call('/purchase-orders/suggestions',undefined,403)
  await call('/reports/idle-stock',undefined,403)
  await call('/products/import-prices',[],403)
  await call('/products/counter',{},403)
  await call('/invoices', {},403)
  const rotate = () => app.request('/api/auth/refresh',{method:'POST', headers:{'x-refresh-token':refresh}})
  const responses = await Promise.all([rotate(), rotate()])
  assert.deepEqual(responses.map(row => row.status).sort(),[200,401])
  await call('/auth/me', undefined,401)
  token = (await responses.find(row => row.status === 200)!.json()).data.token
  await call('/auth/me')
  await call('/auth/logout',{})
  await call('/auth/me',undefined,401)
  token = adminToken
  const salesCredentials = {tenantSlug:'demo',email:'satis@demo.com',password:'demo123'}
  const sales = await call('/auth/login',salesCredentials)
  await call('/users/'+sales.user.id,{active:false},200,'PUT')
  token = sales.token
  await call('/auth/me',undefined,401)
  token = adminToken
  await call('/users/'+sales.user.id,{active:true},200,'PUT')
  token = sales.token
  await call('/auth/me',undefined,401)
  const first = await call('/auth/login',salesCredentials)
  const second = await call('/auth/login',salesCredentials)
  token = first.token
  await call('/auth/password',{currentPassword:salesCredentials.password,newPassword:'Isolated-<b>&test</b>-2026'},200,'PATCH')
  await call('/auth/me',undefined,401)
  token = second.token
  await call('/auth/me',undefined,401)
  token = adminToken
  console.log('Account reactivation and password revocation OK')
  const crossOrigin = await app.request('/api/auth/logout',{method:'POST',headers:{origin:'https://other.invalid'}})
  assert.equal(crossOrigin.status,403)
  console.log('Session rotation, role checks, logout and origin checks OK')
  const bytes = await makeWorkbook([{title:'Katalog',headers:columns,rows:[['TT-100','Deneme ürünü','000132','Adet',15.45,20,20,2,'Test']]}])
  const rows = await readCatalog(new Uint8Array(bytes).buffer)
  assert.equal(rows[0].barcode,'000132')
  await call('/products/import',rows,201)
  await call('/products/import',[{...rows[0],sku:'TT-102',barcode:'0099'}, rows[0]],409)
  const found = await call('/products?search=TT-')
  assert.equal(found.length,1)
  const productId = found[0].id
  const change={id:productId,sku:'TT-100',oldCost:15.45,oldSale:20,costPrice:16,salePrice:22}
  await call('/products/import-prices',[change])
  await call('/products/import-prices',[{...change,salePrice:23}],409)
  const revert={...change,oldCost:16,oldSale:22,costPrice:15.45,salePrice:20}
  await call('/products/import-prices',[revert,{...change,id:'no-such-product',sku:'missing'}],409)
  await call('/products/import-prices',[revert])
  const warehouseId = 'WH-01'
  const move = { productId, warehouseId, type:'in', barcode:'000132', qty:10 }
  await call('/stock/movements',move,201)
  await call('/stock/movements',{...move,barcode:'11111'},422)
  await call('/stock/movements',{...move,type:'out',qty:11},422)
  await call('/stock/movements',{...move,type:'out',qty:2},201)
  assert.equal((await call('/products?search=TT-'))[0].stock,8)
  const [account] = await sql`select id,tenant_id from current_accounts limit 1`
  await sql`update current_accounts set email='invoice@example.org' where id=${account.id}`
  const draft = {
    currentAccountId:account.id, customer:'Deneme',issueDate:'2026-12-01', dueDate:'2026-12-17',
    lines:[{productId,product:'Deneme ürünü',unitPrice:20,quantity:2,taxRate:20}],
  }
  const line = draft.lines[0]
  const stock = async () => {
    const [balance] = await sql`select sum(case when type='out' then -qty else qty end) as available
      from stock_movements where product_id=${productId} and warehouse_id=${warehouseId}`
    return Number(balance.available)
  }
  const overdrawn = {...draft, lines:[{...line,quantity:5},{...line,quantity:4}]}
  await call('/invoices',overdrawn,422)
  await call('/invoices',{...draft,dueDate:'2026-11-30'},400)
  const temp = await call('/invoices',draft,201)
  const tempUrl = '/invoices/'+temp.id
  await call(tempUrl+'/status',{status:'paid'},409,'PUT')
  await call(tempUrl,overdrawn,422,'PUT')
  assert.equal(await stock(),6)
  assert.equal((await call(tempUrl)).lines.length,1)
  await call(tempUrl,{...draft,lines:[{...line,quantity:4.125},{...line,quantity:3.875}]},200,'PUT')
  assert.equal(await stock(),0)
  await call(tempUrl+'/status',{status:'sent'},200,'PUT')
  assert.equal(await stock(),0)
  await call(tempUrl+'/status',{status:'cancelled'},200,'PUT')
  assert.equal(await stock(),8)
  const reserve = () => app.request('/api/invoices',{
    method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
    body:JSON.stringify({...draft,lines:[{...line,quantity:5}]}),
  })
  const attempts = await Promise.all([reserve(), reserve()])
  assert.deepEqual(attempts.map(item => item.status).sort(),[201,422])
  assert.equal(await stock(),3)
  const saved = (await attempts.find(item => item.status === 201)!.json()).data
  await call('/invoices/'+saved.id,undefined,200,'DELETE')
  assert.equal(await stock(),8)
  const quote = await call('/quotations',{
    customer:draft.customer,date:draft.issueDate,validUntil:draft.dueDate,lines:draft.lines,
  },201)
  const quoteUrl = '/quotations/'+quote.id
  await call(quoteUrl,{lines:[{...line,quantity:3}]},200,'PUT')
  const convert = () => call(quoteUrl+'/convert-to-invoice',{})
  const converted = await Promise.all([convert(),convert()])
  assert.equal(converted[0].invoiceId,converted[1].invoiceId)
  assert.equal(await stock(),5)
  await call(quoteUrl,{status:'draft'},409,'PUT')
  await call(quoteUrl,undefined,409,'DELETE')
  await call('/invoices/'+converted[0].invoiceId,undefined,200,'DELETE')
  assert.equal(await stock(),8)
  console.log('Atomic invoice, concurrent reservations, cancellation and quote conversion OK')
  const invoice = await call('/invoices',draft,201)
  await call('/invoices/'+invoice.id+'/status',{status:'sent'},200,'PUT')
  const [other] = await sql`insert into tenants(slug,name) values('other','Other') returning id`
  await sql`insert into users(tenant_id,email,name,password_hash,role) values(${other.id},'other@example.org','Other','disabled','admin')`
  await sql`insert into invoices(id,tenant_id,customer,issue_date,due_date,status) values('OTHER-1',${other.id},'Other','2026-12-01','2026-12-14','sent')`
  const sent: string[] = []
  const mail = async (to:string, _subject:string, html:string) => {
    if (to === 'other@example.org') {
      assert(html.includes('OTHER-1'))
      assert(!html.includes(invoice.id))
    } else assert(!html.includes('OTHER-1'))
    sent.push(to)
  }
  await remind('2026-12-14',mail,true)
  assert(sent.includes('invoice@example.org'))
  assert(sent.includes('other@example.org'))
  assert.equal(await remind('2026-12-14',mail,true),0)
  const [cashAccount] = await sql`select id from finance_accounts where tenant_id=${account.tenant_id} and currency='TRY' and type='cash' and active limit 1`
  const linkedTask = await call('/crm/tasks',{ title:'Tahsilat takibi', relatedType:'invoice', relatedId:invoice.id },201)
  assert.equal(linkedTask.relatedId,invoice.id)
  await call('/invoices/'+invoice.id+'/status',{status:'paid'},409,'PUT')
  await call('/invoices/'+invoice.id+'/status',{status:'paid',financeAccountId:'missing'},409,'PUT')
  const pay = () => call('/invoices/'+invoice.id+'/status',{status:'paid',financeAccountId:cashAccount.id},200,'PUT')
  await Promise.all([pay(),pay()])
  const ledger: Source[] = await call('/reports/sales-ledger')
  assert(!ledger.some(row => row.id === 'OTHER-1'))
  const sale = ledger.find(row => row.id === invoice.id)
  assert(sale)
  assert.equal(sale.net, '4000')
  assert.equal(sale.gross, '4800')
  assert.equal(sale.payments.length, 1)
  assert.equal(sale.payments[0].amount, sale.gross)
  const payments = await sql`select id,amount,finance_account_id from transactions where related_doc_id=${invoice.id}`
  assert.equal(payments.length,1)
  assert.equal(payments[0].finance_account_id,cashAccount.id)
  assert.equal(Number(payments[0].amount),48)
  await call('/finance/transactions/'+payments[0].id,undefined,409,'DELETE')
  await call('/invoices/'+invoice.id+'/status',{status:'cancelled'},409,'PUT')
  const summary = await call('/reports/sales-summary?period=all')
  const [count] = await sql`select count(distinct i.id) as n from invoices i join invoice_lines l on i.id=l.invoice_id
    where i.tenant_id=${account.tenant_id} and i.status in ('paid','overdue','sent')`
  assert.equal(summary.invoiceCount,Number(count.n))
  assert((await call('/reports/sales-summary?period=month')).invoiceCount <= summary.invoiceCount)
  const cash = await call('/reports/cash-flow?period=year')
  const dates = cash.dailySeries.map((row: {date:string}) => row.date)
  assert.deepEqual(dates,[...new Set(dates)].sort())
  assert(cash.totalIncome >= 48)
  await call('/reports/cash-flow?period=invalid',undefined,400)
  console.log('Sales totals and daily cash flow OK')
  sent.length = 0
  await remind('2026-12-17',mail,true)
  assert(!sent.includes('invoice@example.org'))
  console.log('Excel, rollback, barcode, invoice, reminders and payment OK')
}
main().catch(error => { console.error(error); process.exitCode=1 }).finally(() => sql.end())
