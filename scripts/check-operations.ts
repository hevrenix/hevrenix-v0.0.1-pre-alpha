import assert from 'node:assert/strict'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { sql } from '../server/db/client'
import { app } from '../server/app'
import { backup, restore } from '../server/lib/backup'
import { istanbulDate } from '../lib/data/follow-up'
import { salesLedger, type Source } from '../lib/accounting'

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
  const [product] = await sql`select id,tenant_id from products where sku='TT-100'`
  const productId = product.id
  const [cashAccount] = await sql`select id from finance_accounts where tenant_id=${product.tenant_id} and currency='TRY' and type='cash' and active limit 1`
  const stock = async () => {
    const [row] = await sql`select sum(case when type='out' then -qty else qty end) as qty from stock_movements where product_id=${productId} and warehouse_id='WH-01'`
    return Number(row.qty)
  }
  const voucher = {kind:'post',reference:'TEST-1',note:'Tahsilat',date:'2024-03-01',
    lines:[{code:'102',side:'D',cents:'1030'},{code:'120',side:'C',cents:'1030'}]}
  await call('/journal',{...voucher,lines:[voucher.lines[0],{...voucher.lines[1],cents:'1029'}]},400)
  const original = await call('/journal',voucher,201)
  await call('/journal',voucher,409)
  await call('/journal',{kind:'close',date:voucher.date},201)
  await call('/journal',{...voucher,reference:'TEST-2'},409)
  const reverse = {kind:'reverse',date:'2024-03-02',id:original.id}
  await call('/journal',reverse,201)
  await call('/journal',reverse,409)
  const book = await call('/journal')
  assert.equal(book.vouchers.length,2)
  assert.equal(book.vouchers[0].lines[0].side,'C')
  assert.equal(book.closedThrough,voucher.date)
  const before = await stock()
  const basket = {requestId:crypto.randomUUID(),financeAccountId:cashAccount.id,customer:'Test',
    items:[{id:productId,quantity:1,price:20,tax:20}]}
  await call('/invoices/counter',{...basket,financeAccountId:'missing'},422)
  assert.equal(await stock(),before)
  const buy = () => call('/invoices/counter',basket,201)
  const [one,two] = await Promise.all([buy(),buy()])
  assert.equal(one.id,two.id)
  assert.equal(await stock(),before-1)
  await call('/invoices/counter',{...basket,customer:'Diğer'},409)
  const receipts = await sql`select amount from transactions where related_doc_id=${one.id}`
  assert.equal(receipts.length,1)
  assert.equal(Number(receipts[0].amount),24)
  await call('/reports/margins?from=2025-02-01&to=2025-01-01',undefined,400)
  const margins = await call('/reports/margins?from=1900-01-01&to=2099-12-31')
  const margin = margins.find((row:{id:string}) => row.id === productId)
  assert.equal(margin.revenue,'6000')
  assert.equal(margin.cost,'4635')
  console.log('Journal locking, reversal, counter rollback and concurrent checkout OK')
  const paper = {serial:'C001',kind:'check',direction:'pay',amount:'100,50',currency:'USD',rate:'30',due:'2026-12-31',party:'Test'}
  await call('/instruments',{...paper,currency:'TRY'},400)
  const instrument = await call('/instruments',paper,201)
  await call('/instruments',paper,409)
  const paidPaper = {id:instrument.id,status:'settled',rate:'31,5'}
  await call('/instruments/close',paidPaper,200)
  await call('/instruments/close',paidPaper,409)
  const [settled] = await call('/instruments')
  assert.equal(Number(settled.difference),-150.75)
  const [output] = await sql`select id from products where tenant_id=${product.tenant_id} and status='active' and id<>${productId} limit 1`
  const batch = {batch:'B1',warehouseId:'WH-01',output:{id:output.id,qty:2},inputs:[{id:productId,qty:2}]}
  await call('/stock/production',{...batch,inputs:[{id:productId,qty:100000}]},409)
  const assembled = await call('/stock/production',batch,201)
  assert.equal(assembled.unitCost,'15.45')
  await call('/stock/production',batch,409)
  assert.equal(await stock(),before-3)
  const employee = {kind:'add',code:'P1',department:'Satış',name:'Örnek Personel',joined:'2024-01-01'}
  const person = await call('/personnel',employee,201)
  await call('/personnel',employee,409)
  const leave = {kind:'leave',employeeId:person.id,start:'2024-02-01',end:'2024-02-10'}
  const firstLeave = await call('/personnel',leave,201)
  await call('/personnel',{...leave,start:'2024-02-10',end:'2024-02-11'},409)
  await call('/personnel',{kind:'cancel',id:firstLeave.id})
  await call('/personnel',leave,201)
  await call('/personnel',{kind:'active',id:person.id,active:false})
  await call('/personnel',{...leave,start:'2024-02-11',end:'2024-02-12'},404)
  assert.equal((await call('/personnel')).leaves.length,1)
  const [buyer] = await sql`select id from current_accounts where tenant_id=${product.tenant_id} and active and type='customer' limit 1`
  const customerId=buyer.id
  await sql`insert into stock_movements(tenant_id,warehouse_id,product_id,type,qty)
    values (${product.tenant_id},'WH-01',${productId},'in',4)`
  const startQty=await stock()
  await call('/wholesale',{kind:'price',customerId,productId,
    terms:{pack:2,box:2,special:1800,dealer:1000,minimum:4,volume:500}})
  const revision=crypto.randomUUID()
  const vehicle={make:'Test',model:'A',engine:'1.3',from:2015,to:2019,source:'Test data'}
  const card={revision,vehicles:[vehicle],shelf:'B-21',group:'G',oem:['OEM1'],makerCode:'M',warranty:12,offers:[]}
  await sql`update products set part=${JSON.stringify(card)}::jsonb where id=${productId}`
  const item={id:productId,count:1,unit:'box',quantity:4,price:1539,tax:2000,partRevision:revision,vehicleIndex:0}
  const order={kind:'sale',requestId:crypto.randomUUID(),customerId,items:[item],
    issueDate:istanbulDate(),dueDate:istanbulDate(),note:'Sevkiyat testi'}
  await call('/wholesale',{...order,items:[{...item,price:1}]},409)
  await call('/wholesale',{...order,items:[{...item,partRevision:crypto.randomUUID()}]},409)
  await call('/wholesale',{...order,items:[{...item,vehicleIndex:1}]},409)
  const [{id:invoice},retry]=await Promise.all([call('/wholesale',order),call('/wholesale',order)])
  assert.equal(invoice,retry.id)
  await sql`update products set part=null where id=${productId}`
  assert.equal(await stock(),startQty-4)
  await call('/invoices/'+invoice+'/status',{status:'paid',financeAccountId:cashAccount.id},409,'PUT')
  const pay={kind:'payment',invoice,account:cashAccount.id,requestId:crypto.randomUUID(),revision:0,amount:5000}
  await Promise.all([call('/wholesale',pay),call('/wholesale',pay)])
  await call('/wholesale',{...pay,requestId:crypto.randomUUID(),revision:1,amount:2388},409)
  const move=(kind:string,revision:number)=>({kind,revision,invoice,note:'Test',requestId:crypto.randomUUID()})
  await call('/wholesale',move('deliver',1),409)
  await call('/wholesale',move('ship',1))
  await call('/wholesale',move('deliver',2))
  const back={...move('return',3),productId,quantity:2}
  await call('/wholesale',back,409)
  assert.equal(await stock(),startQty-4)
  await call('/wholesale',{...back,account:cashAccount.id})
  assert.equal(await stock(),startQty-2)
  await call('/wholesale',{...move('return',4),productId,quantity:3,account:cashAccount.id},409)
  const doc=await call('/invoices/'+invoice)
  assert.equal(doc.wholesale.gross,3694)
  assert.equal(doc.wholesale.received,3694)
  assert.equal(doc.wholesale.stage,'delivered')
  const snapshot=doc.wholesale.items[0].part
  assert.deepEqual(snapshot.vehicle,vehicle)
  assert.equal(snapshot.shelf,'B-21')
  assert.equal('offers' in snapshot,false)
  const source:Source=(await call('/reports/sales-ledger')).find((s:Source)=>s.id===invoice)
  const posting=salesLedger([source])
  assert.equal(source.payments.length,2)
  assert.equal(posting.issues.length,0)
  assert.equal(posting.debit,posting.credit)
  assert.equal(posting.balance.find(b=>b.code==='120')?.net,BigInt(0))
  await call('/wholesale',{...move('return',4),productId,quantity:2,account:cashAccount.id})
  assert.equal(await stock(),startQty)
  console.log('Wholesale prices, dispatch, partial receipt, duplicate prevention, refunds and ledger OK')
  const archive = await backup()
  await sql`create database erp_restore`
  const target = postgres(process.env.DATABASE_URL!.replace(/\/postgres$/, '/erp_restore'),{max:1})
  try {
    await migrate(drizzle(target),{migrationsFolder:'server/db/migrations'})
    await restore(archive,target)
    const tables = await sql`select tablename from pg_tables where schemaname='public' and tablename <> 'refresh_tokens'`
    for (const { tablename } of tables) {
      const [original] = await sql`select count(*) from ${sql(tablename)}`
      const [copy] = await target`select count(*) from ${target(tablename)}`
      assert.equal(original.count,copy.count,tablename)
    }
    await assert.rejects(restore(archive,target),/boş/)
    console.log('Restore verified',tables.length,'tables')
  } finally { await target.end() }
}
main().catch(error => { console.error(error); process.exitCode=1 }).finally(() => sql.end())
