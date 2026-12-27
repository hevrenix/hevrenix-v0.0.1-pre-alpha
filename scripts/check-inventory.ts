import assert from 'node:assert/strict'
import { app } from '../server/app'
import { sql } from '../server/db/client'
import { istanbulDate } from '../lib/data/follow-up'

async function main() {
  assert(process.env.ERP_TEST_RUN && process.env.DATABASE_URL?.startsWith('postgres://erp_test:'))
  let token = ''
  async function request(path: string, body?: unknown, method = body ? 'POST' : 'GET') {
    return app.request('/api' + path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    })
  }
  async function call(path: string, body?: unknown, status = 200, method?: string) {
    const response = await request(path, body, method)
    const json = await response.json()
    assert.equal(response.status, status, path + ' ' + (json.error || response.status))
    return json.data
  }
  token = (await call('/auth/login', {
    email: 'admin@demo.com', password: 'demo123', tenantSlug: 'demo',
  })).token
  const product = await call('/products', {
    sku: 'INV-001', name: 'Depo test ürünü', openingStock: 10.75,
    costPrice: 8.75, salePrice: 12, taxRate: 10, reorderPoint: 3, unit: 'kg',
  }, 201)
  const card = '/products/' + product.id
  const stock = async () => (await call(card)).stock
  const balance = async () => Object.fromEntries((await call(card + '/stock'))
    .map((row: { warehouseId: string; qty: string }) => [row.warehouseId, Number(row.qty)]))
  const [warehouseId] = Object.keys(await balance())
  assert.equal(await stock(), 10.75)
  assert.deepEqual(await balance(), { [warehouseId]: 10.75 })
  const idle = (days:number)=>call('/reports/idle-stock?search=INV-001&days='+days)
  assert.equal((await idle(30)).total,0)
  await call('/reports/idle-stock?days=31', undefined, 400)
  const [{created_at}] = await sql`select created_at from stock_movements where product_id=${product.id}`
  await sql`update stock_movements set created_at=${istanbulDate()}::date-60 where product_id=${product.id}`
  assert.equal((await idle(30)).never,1)
  const sixty = await idle(60)
  assert.equal(sixty.items[0].age,60)
  assert.equal(sixty.amount,'9406')
  assert.equal((await idle(90)).total,0)
  await sql`update stock_movements set created_at=${created_at} where product_id=${product.id}`
  const edited = await call(card, {
    stockAdjustment: { expectedStock: 10.75, newStock: 10.5 },
  }, 200, 'PUT')
  assert.equal(Number(edited.costPrice), 8.75)
  assert.equal(Number(edited.salePrice), 12)
  assert.equal(Number(edited.taxRate), 10)
  assert.equal(edited.reorderPoint, 3)
  assert.equal(edited.unit, 'kg')
  await call(card, { name: 'Eski kayıt', stockAdjustment: { expectedStock: 10.75, newStock: 8 } }, 409, 'PUT')
  assert.equal((await call(card)).name, product.name)

  const target = await call('/stock/warehouses', { name: 'Transfer deneme deposu' }, 201)
  const transfer = {
    type: 'transfer', productId: product.id, warehouseId, destinationWarehouseId: target.id, qty: 6.25,
  }
  const movements = '/stock/movements'
  await call(movements, { ...transfer, destinationWarehouseId: warehouseId }, 422)
  await call(movements, { ...transfer, destinationWarehouseId: 'WH-MISSING' }, 404)
  const attempts = await Promise.all([request(movements, transfer), request(movements, transfer)])
  assert.deepEqual(attempts.map(response => response.status).sort(), [201, 422])
  assert.deepEqual(await balance(), { [warehouseId]: 4.25, [target.id]: 6.25 })
  const legs = await call(movements + '?productId=' + product.id + '&type=transfer')
  assert.equal(legs.length, 2)
  assert(legs.every((leg: {unit: string}) => leg.unit === 'kg'))
  assert(legs[0].relatedDocId)
  assert.equal(legs[0].relatedDocId, legs[1].relatedDocId)
  await call(movements, { type: 'adjustment', productId: product.id, warehouseId, qty: -4.251 }, 422)
  await call(card, { salePrice: 99, stockAdjustment: { expectedStock: 10.5, newStock: 1 } }, 422, 'PUT')
  assert.equal(Number((await call(card)).salePrice), 12)
  assert.equal(await stock(), 10.5)

  const line = { product: product.name, productId: product.id, unitPrice: 8.75 }
  const order = {
    supplier: 'Test', orderDate: '2026-12-13', status: 'ordered', warehouseId,
    lines: [{ ...line, quantity: 2 }, { ...line, quantity: 1.25 }],
  }
  const purchase = await call('/purchase-orders', order, 201)
  const path = '/purchase-orders/' + purchase.id
  const { lines } = await call(path)
  await call(path + '/status', { status: 'received' }, 409, 'PUT')
  const receive = (lineId: string, receivedQty: number, status = 200) =>
    call(path + '/receive', { lines: [{ lineId, receivedQty }] }, status)
  await receive(lines[0].id, 0.1)
  await call('/purchase-orders/suggestions?days=0', undefined, 400)
  await sql`update products set reorder_point=15 where id=${product.id}`
  const suggestion = async () => (await call('/purchase-orders/suggestions')).suggestions
    .find((r: {id:string}) => r.id === product.id)
  const partial = await suggestion()
  assert.equal(partial.stock, 10.6)
  assert.equal(partial.incoming, 3.15)
  assert.equal(partial.quantity, 1.25)
  const receiptHistory = () => sql`select id, qty, created_by, created_at from stock_movements
    where related_doc_type='purchase_order' and related_doc_id=${purchase.id} order by created_at,id`
  const [original] = await receiptHistory()
  assert.equal(Number(original.qty), 0.1)
  const receipts = await Promise.all([receive(lines[0].id, 2), receive(lines[1].id, 1.25)])
  assert.deepEqual(receipts.map(receipt => receipt.status).sort(), ['partial', 'received'])
  const complete = await suggestion()
  assert.equal(complete.incoming, 0)
  assert.equal(complete.quantity, 1.25)
  await sql`update products set reorder_point=3 where id=${product.id}`
  await receive(lines[0].id, 2)
  const history = await receiptHistory()
  assert.deepEqual(history.find(item => item.id === original.id), original, 'Partial receipt must preserve the original movement')
  assert.deepEqual(history.map(item => Number(item.qty)).sort((a,b) => a-b), [0.1, 1.25, 1.9])
  await receive(lines[0].id, 1, 409)
  await receive(lines[1].id, 1.251, 422)
  assert.equal((await call(path)).status, 'received')
  assert.deepEqual(await balance(), { [warehouseId]: 7.5, [target.id]: 6.25 })
  await call('/purchase-orders', {
    ...order, status: 'received', lines: [{ ...line, quantity: 0.5 }],
  }, 201)
  assert.equal(await stock(), 14.25)
  await call('/purchase-orders', { ...order, expectedDate:'2026-12-12' }, 422)
  const frozen = await call('/purchase-orders', { ...order, warehouseId:target.id }, 201)
  const [pending] = (await call('/purchase-orders/' + frozen.id)).lines
  await sql`update warehouses set active=false where id=${target.id}`
  await call('/purchase-orders', { ...order, warehouseId:target.id }, 404)
  await call('/purchase-orders/' + frozen.id + '/receive', { lines:[{lineId:pending.id,receivedQty:1}] },409)
  assert.equal(Number((await call('/purchase-orders/' + frozen.id)).lines[0].receivedQty),0)
  await sql`update warehouses set active=true where id=${target.id}`
  console.log('Stock adjustments, concurrent transfers and purchase receipts OK')

  const admin = token
  const credentials = { email: 'role-change@example.org', password: 'Session <strong>test</strong> 2026' }
  const user = await call('/users', { ...credentials, name: 'Test', role: 'sales' }, 201)
  const login = () => call('/auth/login', { ...credentials, tenantSlug: 'demo' })
  const session = await login()
  await call('/users/' + user.id, { role: 'manager' }, 200, 'PUT')
  token = session.token
  await call('/auth/me', undefined, 401)
  token = (await login()).token
  assert.equal((await call('/auth/me')).role, 'manager')
  await call('/users', undefined, 403)
  console.log('Role change revocation and manager permissions OK')

  const customer = await call('/current-accounts', {name:'Kapatma denemesi', type:'customer',creditLimit:150}, 201)
  const accountPath = '/current-accounts/' + customer.id
  const editedCustomer = await call(accountPath, {name:'İkinci deneme'}, 200, 'PUT')
  assert.equal(Number(editedCustomer.creditLimit),150)
  const draft = {
    customer:editedCustomer.name, currentAccountId:customer.id, issueDate:'2026-12-10', dueDate:'2026-12-11',
    lines:[{product:'Hizmet',quantity:1,unitPrice:100}],
  }
  const invoice = await call('/invoices',draft,201)
  await call(accountPath,undefined,409,'DELETE')
  await call('/invoices/'+invoice.id,undefined,200,'DELETE')
  const transactions = '/finance/transactions'
  const [bank] = await sql`select id from finance_accounts where currency='TRY' and active=true limit 1`
  const entry = {
    currentAccountId:customer.id, financeAccountId:bank.id, date:'2026-12-10',
    description:'Cari denemesi', type:'income', amount:10.25,
  }
  await call(transactions,{...entry,amount:0.001},400)
  const [foreign] = await sql`select id from finance_accounts where currency='USD' and active limit 1`
  await call(transactions, {...entry, financeAccountId:foreign.id}, 422)
  const before = await call('/finance/summary')
  await call(transactions, {...entry, financeAccountId:foreign.id, currentAccountId:null}, 201)
  assert.deepEqual(await call('/finance/summary'),before)
  console.log('Foreign currency excluded from TRY accounts and summary OK')
  const listBalance = async () => (await call('/current-accounts?search=' + encodeURIComponent(editedCustomer.name)))
    .find((row: { id: string }) => row.id === customer.id).balance
  assert.equal(await listBalance(), 0)
  const payment = await call(transactions,entry,201)
  assert.equal(await listBalance(), 10.25)
  await call(accountPath,undefined,409,'DELETE')
  await call(transactions+'/'+payment.id,undefined,403,'DELETE')
  token = admin
  await call('/users/' + user.id, undefined, 200, 'DELETE')
  await call(transactions+'/'+payment.id,undefined,200,'DELETE')
  await call(accountPath,undefined,200,'DELETE')
  await call(accountPath+'/statement',undefined,404)
  await call(transactions,entry,404)
  await call('/invoices',draft,404)
  await call('/purchase-orders',{...order,currentAccountId:customer.id},404)
  await call('/quotations',{
    customer:draft.customer, currentAccountId:customer.id, date:draft.issueDate, validUntil:draft.dueDate, lines:draft.lines,
  },404)
  console.log('Current account deactivation, blocked writes and zero-balance checks OK')
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
}).finally(() => sql.end())
