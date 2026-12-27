import { execFileSync, spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'

const dir = mkdtempSync(join(tmpdir(), 'erp-test-'))
const bin = process.env.PG_BIN || (process.platform === 'win32' ? resolve('node_modules/@embedded-postgres/windows-x64/native/bin') : '')
const pg = (tool, ...args) => execFileSync(bin ? join(bin,tool) : tool, args, { windowsHide: true, stdio: 'inherit' })
const data = join(dir, 'data')
const password = randomBytes(24).toString('hex')
const pwfile = join(dir, 'password')
writeFileSync(pwfile, password, {mode: 0o600})
const listener = createServer().listen(0,'127.0.0.1')
await once(listener,'listening')
const { port } = listener.address()
listener.close()
let started = false
let client
try {
  pg('initdb','-D',data,'-U','erp_test','--pwfile='+pwfile,'--auth=scram-sha-256','--no-locale','-E','UTF8')
  pg('pg_ctl','-D',data,'-l',join(dir,'postgres.log'),'-o','-p '+port+' -h 127.0.0.1 -c unix_socket_directories=','-w','start')
  started = true
  const url = 'postgres://erp_test:'+password+'@127.0.0.1:'+port+'/postgres'
  client = postgres(url, { max: 1 })
  await migrate(drizzle(client), { migrationsFolder: 'server/db/migrations' })
  const env = {...process.env, DATABASE_URL:url, ERP_TEST_RUN:dir, APP_ORIGIN:"", NODE_ENV:"test", SEED_PASSWORD:"demo123", ALLOW_DEMO_LOGIN:"1", JWT_SECRET:randomBytes(36).toString('hex'), SMTP_HOST:'', REDIS_URL:'', UPSTASH_REDIS_REST_URL:'', UPSTASH_REDIS_REST_TOKEN:'', BACKUP_DIR:join(dir,'backups')}
  env.MFA_ENCRYPTION_KEY = randomBytes(32).toString('hex')
  const run = (script, ...args) => execFileSync(process.execPath,['--import','tsx',script,...args], { env, windowsHide:true, stdio:'inherit' })
  run('server/db/seed.ts')
  console.log('PostgreSQL migrations and seed OK')
  const ids = await client`select id from users order by id`
  const repeat = spawnSync(process.execPath, ['--import','tsx','server/db/seed.ts'], { env, windowsHide:true, encoding:'utf8' })
  assert.equal(repeat.status, 1)
  assert.match(repeat.stderr, /yalnızca boş veritabanına/)
  assert.deepEqual(await client`select id from users order by id`, ids)
  console.log('Repeated seeding blocked without replacing existing users OK')
  run('scripts/check-erp.ts')
  run('scripts/check-operations.ts')
  run('scripts/check-inventory.ts')
  run('scripts/check-mfa.ts')
  if (process.argv.includes('--browser')) {
    // Each shard has its own API process so unrelated login flows do not share a minute's quota.
    run('scripts/browser-erp.ts', 'playwright-1')
    run('scripts/browser-erp.ts', 'playwright-2')
    // The same display name is legitimate for two products with different SKUs.
    await client`insert into products(id, tenant_id, sku, name)
      select 'DOC-OTHER', tenant_id, 'INV-OTHER', name from products where sku='INV-001'`
    run('scripts/browser-erp.ts','documents')
    run('scripts/browser-erp.ts')
    for (const scenario of ['reorder','retail','sales', 'crm', 'security','staff']) run('scripts/browser-erp.ts', scenario)
  }
} catch (error) {
  if (!started) {
    try { console.error(readFileSync(join(dir,'postgres.log'),'utf8').slice(-500)) } catch {}
  }
  console.error(error.cause?.message ?? error.message)
  process.exitCode = 1
} finally {
  await client?.end()
  if (started) pg('pg_ctl','-D',data,'-m','fast','-w','stop')
  rmSync(dir,{recursive:true,force:true})
}
