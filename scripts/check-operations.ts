import assert from 'node:assert/strict'
import {clearFilter} from '../lib/auto-parts'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { sql } from '../server/db/client'
import { app } from '../server/app'
import { backup, restore } from '../server/lib/backup'
import { writeFile, readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { uploadBackup, withDecryptedBackup } from '../server/lib/remote-backup'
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
  const sessions:Record<string,string>={}
  for(const role of ['counter','cashier','warehouse']){
    const credentials={email:role+'@example.test',password:'Local test only 4321'}
    await call('/users',{...credentials,role,name:'Test '+role},201)
    const login=await call('/auth/login',{...credentials,tenantSlug:'demo'})
    sessions[role]=login.token
    token=login.token
    assert.equal((await call('/auth/me')).role,role)
    for(const path of ['/users','/products','/finance/accounts','/invoices','/wholesale','/reports/sales-ledger'])
      await call(path,undefined,403)
    token=admin.token
  }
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
  const counter=(search:string,page=0,filter=clearFilter)=>call('/products/counter',{search,page,filter,ids:[productId]})
  const prefix='BENCH'+crypto.randomUUID().slice(0,8)
  await sql`insert into products(id,sku,name,tenant_id)
    select ${prefix}::text||i,${prefix}::text||i,'Test filtre',${product.tenant_id}
    from generate_series(1,10000) i`
  const t0=performance.now()
  const first=await counter(prefix)
  const t1=performance.now()
  const second=await counter(prefix,1)
  console.log('Counter 10k, cold/warm ms',Math.round(t1-t0),Math.round(performance.now()-t1))
  assert.equal(first.total,10000)
  assert.equal(first.matches.length,40)
  assert.equal(new Set([...first.matches,...second.matches].map(r=>r.p.id)).size,80)
  assert.equal(second.pinned[0].id,productId)
  assert.equal((await counter(prefix+'9999')).exact.sku,prefix+'9999')
  assert.equal((await counter('OEM1',0,{...clearFilter,stock:true,group:'G',year:'2016'})).matches[0].p.id,productId)
  assert.equal((await counter('Test 1.3 2021')).total,0)
  const [movement]=await sql`insert into stock_movements(tenant_id,warehouse_id,product_id,type,qty)
    values (${product.tenant_id},'WH-01',${productId},'in',2) returning id`
  assert.equal((await counter('OEM1')).pinned[0].stock,first.pinned[0].stock+2)
  await sql`delete from stock_movements where id=${movement.id}`
  assert.equal((await counter('OEM1')).pinned[0].stock,first.pinned[0].stock)
  await sql`delete from products where tenant_id=${product.tenant_id} and left(id,13)=${prefix}`
  assert.equal((await counter(prefix)).total,0)
  const item={id:productId,count:1,unit:'box',quantity:4,price:1539,tax:2000,partRevision:revision,vehicleIndex:0}
  const order={kind:'sale',requestId:crypto.randomUUID(),customerId,items:[item],
    issueDate:istanbulDate(),dueDate:istanbulDate(),note:'Sevkiyat testi'}
  await call('/wholesale',{...order,items:[{...item,price:1}]},409)
  await call('/wholesale',{...order,items:[{...item,partRevision:crypto.randomUUID()}]},409)
  await call('/wholesale',{...order,items:[{...item,vehicleIndex:1}]},409)
  token=sessions.counter
  await call('/vehicles/search',{customerId,term:''},403)
  await call('/vehicles/save',{},403)
  const desk=await call('/wholesale/work')
  assert(desk.customers.some((c:{id:string})=>c.id===customerId))
  const lookup=await call('/wholesale/lookup',{customerId,search:'TT-100',page:0})
  assert.equal(lookup.items[0].partRevision,revision)
  assert(!('costPrice' in lookup.items[0])&&!('offers' in lookup.items[0]))
  await call('/wholesale',{...order,dueDate:'2099-01-01'},403)
  await call('/wholesale',{kind:'price',customerId,productId,terms:lookup.items[0].terms},403)
  const [{id:invoice},retry]=await Promise.all([call('/wholesale',order),call('/wholesale',order)])
  token=admin.token
  assert.equal(invoice,retry.id)
  await sql`update products set part=null where id=${productId}`
  assert.equal(await stock(),startQty-4)
  assert.equal((await counter('TT-100')).exact.stock,first.pinned[0].stock-4)
  await call('/invoices/'+invoice+'/status',{status:'paid',financeAccountId:cashAccount.id},409,'PUT')
  const pay={kind:'payment',invoice,account:cashAccount.id,requestId:crypto.randomUUID(),revision:0,amount:5000}
  token=sessions.counter
  await call('/wholesale',pay,403)
  token=sessions.cashier
  await call('/wholesale',order,403)
  const cashWork=await call('/wholesale/work?q='+invoice)
  assert.equal(cashWork.jobs[0].balance,7387)
  assert(!('lines' in cashWork.jobs[0]))
  const paid=await Promise.all([call('/wholesale',pay),call('/wholesale',pay)])
  assert.deepEqual(paid,[{id:invoice},{id:invoice}])
  await call('/wholesale',{...pay,requestId:crypto.randomUUID(),revision:1,amount:2388},409)
  const move=(kind:string,revision:number)=>({kind,revision,invoice,note:'Test',requestId:crypto.randomUUID()})
  await call('/wholesale',move('ship',1),403)
  token=sessions.warehouse
  await call('/wholesale',pay,403)
  await call('/wholesale/lookup',{customerId,search:'TT-100',page:0},403)
  const warehouse=await call('/wholesale/work?q='+invoice)
  assert.equal(warehouse.jobs[0].lines[0].shelf,'B-21')
  assert(!('balance' in warehouse.jobs[0])&&!('state' in warehouse.jobs[0]))
  await call('/wholesale',move('deliver',1),409)
  await call('/wholesale',move('ship',1))
  await call('/wholesale',move('deliver',2))
  const back={...move('return',3),productId,quantity:2}
  await call('/wholesale',back,403)
  token=admin.token
  console.log('Staff role isolation, sale, cash receipt and warehouse handoff OK')
  await call('/wholesale',back,409)
  assert.equal(await stock(),startQty-4)
  await call('/wholesale',{...back,account:cashAccount.id})
  assert.equal(await stock(),startQty-2)
  const netSales = async () => (await call('/purchase-orders/suggestions?days=1&horizon=180'))
    .suggestions.find((r:{id:string}) => r.id===productId)?.sold ?? 0
  assert.equal(await netSales(),3) // One counter sale plus two remaining wholesale units.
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
  const credentials={email:'warranty@example.test',password:'Local test only 4321'}
  await call('/users',{...credentials,name:'Test warranty',role:'manager'},201)
  token=(await call('/auth/login',{...credentials,tenantSlug:'demo'})).token
  const claim={...move('claim',4),productId,quantity:1,serial:'SN-01'}
  const pending=await call('/wholesale',claim)
  assert.equal(pending.state.gross,3694)
  assert.equal(pending.state.received,3694)
  assert.equal(await stock(),startQty-2)
  await call('/wholesale',{...claim,...move('claim',5)},409)
  await call('/wholesale',{...move('return',5),productId,quantity:2,account:cashAccount.id},409)
  const claimId=claim.requestId
  await call('/wholesale',{...move('supplier',5),claimId})
  await call('/wholesale',{...move('supplier',6),claimId},409)
  const damage={...move('return',6),claimId,productId,quantity:1}
  await call('/wholesale',damage,409)
  await call('/wholesale',{...damage,quantity:2,account:cashAccount.id},409)
  const approve=()=>call('/wholesale',{...damage,account:cashAccount.id})
  const [approved,duplicate]=await Promise.all([approve(),approve()])
  assert.equal(approved.state.movements.length,7)
  assert.equal(duplicate.state.damaged[productId],1)
  assert.equal(await stock(),startQty-2)
  await call('/wholesale',{...move('release',7),claimId,resolution:'repaired'},409)
  const repaired={...move('claim',7),productId,quantity:1}
  await call('/wholesale',repaired)
  await call('/wholesale',{...move('release',8),claimId:repaired.requestId,resolution:'repaired'})
  await call('/wholesale',{...move('return',9),productId,quantity:1,account:cashAccount.id})
  assert.equal(await stock(),startQty-1)
  const finalSource:Source=(await call('/reports/sales-ledger')).find((s:Source)=>s.id===invoice)
  assert.equal(salesLedger([finalSource]).issues.length,0)
  const finalMargin=(await call('/reports/margins?from=1900-01-01&to=2099-12-31')).find((r:{id:string})=>r.id===productId)
  assert.equal(finalMargin.revenue,'6000')
  assert.equal(await netSales(),1) // The counter sale remains after the wholesale refunds.
  assert.equal(finalMargin.cost,'6180')
  console.log('Warranty quarantine, duplicate refund prevention, repair, retained cost and ledger OK')
  console.log('Wholesale prices, dispatch, partial receipt, duplicate prevention, refunds and ledger OK')
  const registration={customerId,plate:'34 tst 0123',vin:'TEST1234567890123',make:'Test',model:'A',engine:'1.3',year:2016}
  const register=(vehicle:typeof registration,status=200,previous?:{id:string;revision:string})=>
    call('/vehicles/save',{vehicle,previous},status)
  const car=await register(registration)
  assert.equal(car.plate,'34TST0123')
  await register({...registration,vin:'',plate:'34-TST-0123'},409)
  await register({...registration,plate:''},409)
  const byVin=await call('/vehicles/search',{term:'7890123',customerId:''})
  assert.equal(byVin.rows[0].id,car.id)
  const ref={id:car.id,revision:car.revision}
  const changed=await register({...registration,plate:'06 TST 123',year:2021},200,ref)
  await register(registration,409,ref)
  await sql`update products set part=${JSON.stringify(card)}::jsonb where id=${productId}`
  const vehicleSale={...order,requestId:crypto.randomUUID(),items:[{...item,unit:'base',quantity:1,price:1620}]}
  await call('/wholesale',{...vehicleSale,customerVehicle:ref},409)
  await call('/wholesale',{...vehicleSale,customerVehicle:changed},409)
  const corrected=await register(registration,200,changed)
  const linked=await call('/wholesale',{...vehicleSale,customerVehicle:corrected})
  const linkedInvoice=await call('/invoices/'+linked.id)
  assert.deepEqual(linkedInvoice.wholesale.customerVehicle,{id:car.id,revision:corrected.revision})
  await call('/wholesale',{...move('return',0),invoice:linked.id,productId,quantity:1})
  await sql`update products set part=null where id=${productId}`
  assert.equal(await stock(),startQty-1)
  console.log('Vehicle lookup, uniqueness, stale revision, fitment mismatch and sale link OK')
  const archive = await backup()
  const remote = archive+'.enc'
  const key = randomBytes(32).toString('hex')
  const config = {BACKUP_REMOTE_URL:'https://backup.invalid/test',BACKUP_REMOTE_TOKEN:'test',BACKUP_REMOTE_KEY:key}
  assert.equal(await uploadBackup(archive,{}),false)
  await assert.rejects(uploadBackup(archive,{...config,BACKUP_REMOTE_URL:'http://backup.invalid'}),/HTTPS/)
  await assert.rejects(uploadBackup(archive,config,async()=>new Response(null,{status:403})),/Yerel/)
  let attempts=0
  assert.equal(await uploadBackup(archive,config,async(url,init)=>{
    attempts++
    assert.equal(init?.method,'PUT')
    assert.equal(init?.redirect,'error')
    assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer test')
    assert.match(String(url),/^https:\/\/backup\.invalid\/test\/erp-.*\.gz\.enc$/)
    if(attempts===1) return new Response(null,{status:503})
    await writeFile(remote,Buffer.from(await (init?.body as Blob).arrayBuffer()))
    return new Response(null,{status:201})
  }),true)
  assert.equal(attempts,2)
  assert.notDeepEqual(await readFile(remote),await readFile(archive))
  let opened=false
  const invalid=await readFile(remote)
  invalid[invalid.length-1]^=1
  await writeFile(remote+'.bad',invalid)
  await assert.rejects(withDecryptedBackup(remote+'.bad',async()=>{opened=true},key))
  await assert.rejects(withDecryptedBackup(remote,async()=>{opened=true},randomBytes(32).toString('hex')))
  assert.equal(opened,false)
  await sql`create database erp_restore`
  const target = postgres(process.env.DATABASE_URL!.replace(/\/postgres$/, '/erp_restore'),{max:1})
  try {
    await migrate(drizzle(target),{migrationsFolder:'server/db/migrations'})
    await withDecryptedBackup(remote,async plain=>{
      assert.deepEqual(await readFile(plain),await readFile(archive))
      await restore(plain,target)
    },key)
    console.log('Encrypted remote backup, retry, tamper detection and recovery OK')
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
