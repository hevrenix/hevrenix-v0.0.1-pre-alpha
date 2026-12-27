import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, unlink } from 'node:fs/promises'
import { createGunzip, createGzip } from 'node:zlib'
import { pipeline } from 'node:stream/promises'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { sql } from '../db/client'

// Parent tables first. Sessions are deliberately not restored.
const tables = [
  'tenants','users','company_settings','current_accounts','product_categories','products',
  'warehouses','leads','companies','contacts','deals','tasks','quotations','quotation_lines',
  'invoices','invoice_lines','purchase_orders','purchase_order_lines','finance_accounts',
  'transactions','stock_movements','audit_logs',
  'journal_entries','journal_closings','counter_sales','instruments',
  'employees','employee_leaves',
  'wholesale_prices',
  'customer_vehicles',
]
const header = 'adakan-erp-v4'
export async function backup(dir = process.env.BACKUP_DIR ?? './backups') {
  if (!dir) throw new Error('BACKUP_DIR gerekli')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const name = 'erp-' + new Date().toISOString().replace(/:/g, '-') + '-' + randomUUID() + '.jsonl.gz'
  const target = join(dir, name)
  const partial = target + '.partial'
  try {
    await sql.begin('isolation level repeatable read read only', async (tx) => {
      async function* records() {
        yield header + '\n'
        for (const table of tables) {
          yield '@' + table + '\n'
          for await (const rows of tx`select row_to_json(r)::text as value from public.${tx(table)} r`.cursor(250)) {
            for (const row of rows) yield row.value + '\n'
          }
        }
        yield '@end\n'
      }
      await pipeline(records(), createGzip(), createWriteStream(partial, { flags: 'wx', mode: 0o600 }))
    })
    await rename(partial, target)
    return target
  } catch (error) {
    await unlink(partial).catch(() => {})
    throw error
  }
}

// Restore into a separately provisioned, migrated, empty database only.
export async function restore(file: string, target: typeof sql) {
  await target.begin(async (tx) => {
    for (const table of tables) {
      await tx`lock table public.${tx(table)} in access exclusive mode`
      if (table !== 'tenants' && (await tx`select 1 from public.${tx(table)} limit 1`).length) throw new Error('Hedef boş olmalı')
    }
    // Migration 0003 inserts exactly one empty demo tenant on a fresh install.
    const tenants = await tx`select slug, name from public.tenants`
    if (tenants.length) {
      if (tenants.length !== 1 || tenants[0].slug !== 'demo' || tenants[0].name !== 'Demo Tenant') throw new Error('Hedef boş olmalı')
      await tx`delete from public.tenants where slug = 'demo' and name = 'Demo Tenant'`
    }
    const stream = createReadStream(file)
    const unzip = createGunzip()
    const lines = createInterface({ input: unzip, crlfDelay: Infinity })
    lines.on('error', () => lines.close())
    const reading = pipeline(stream, unzip)
    reading.catch(() => lines.close())
    let index = -2
    let sections = tables
    try {
      for await (const line of lines) {
        if (index === -2 && [header,'adakan-erp-v1','adakan-erp-v2','adakan-erp-v3'].includes(line)) {
          if (line === 'adakan-erp-v3') sections = tables.slice(0, tables.indexOf('customer_vehicles'))
          if (line === 'adakan-erp-v2') sections = tables.slice(0, tables.indexOf('wholesale_prices'))
          if (line === 'adakan-erp-v1') sections = tables.slice(0, tables.indexOf('journal_entries'))
          index++
          continue
        }
        if (line.startsWith('@') && index >= -1 && index < sections.length && line === '@' + (sections[index+1] ?? 'end')) {
          index++
          continue
        }
        const table = sections[index]
        if (!table || !line.startsWith('{')) throw new Error('Geçersiz yedek')
        await tx`insert into public.${tx(table)} select * from json_populate_record(null::public.${tx(table)}, ${line}::text::json)`
      }
      await reading
      if (index !== sections.length) throw new Error('Eksik yedek')
    } finally {
      stream.destroy()
      unzip.destroy()
    }
  })
}
