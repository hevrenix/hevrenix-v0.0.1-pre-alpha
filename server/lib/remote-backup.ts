import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, openAsBlob } from 'node:fs'
import { appendFile, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { setTimeout as wait } from 'node:timers/promises'

const magic = Buffer.from('HEVRENIX1')
const headerSize = magic.length + 12
const tagSize = 16

function keyBytes(key?: string) {
  if (!key || !/^[0-9a-f]{64}$/i.test(key)) throw new Error('BACKUP_REMOTE_KEY 64 onaltılık karakter olmalı.')
  return Buffer.from(key,'hex')
}

async function temporary<T>(work:(file:string)=>Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(),'hevrenix-backup-'))
  try { return await work(join(dir,'archive')) }
  finally { await rm(dir,{recursive:true,force:true}) }
}

// Only the authenticated encrypted file crosses the network. Keep the local gzip
// independent so that a failed transfer cannot prevent local recovery.
export async function uploadBackup(file:string, env:Record<string,string|undefined>=process.env, send:typeof fetch=fetch) {
  const {BACKUP_REMOTE_URL:base,BACKUP_REMOTE_TOKEN:token,BACKUP_REMOTE_KEY:key} = env
  if (!base && !token && !key) return false
  if (!base || !token?.trim()) throw new Error('Uzak yedek adresi ve erişim belirteci gerekli.')
  const url = new URL(base)
  if (url.protocol!=='https:' || url.username || url.password || url.search || url.hash)
    throw new Error('Uzak yedek için HTTPS dizin adresi gerekli.')
  url.pathname = url.pathname.replace(/\/+$/,'') + '/' + encodeURIComponent(basename(file)) + '.enc'
  const iv = randomBytes(12)
  const header = Buffer.concat([magic,iv])
  const cipher = createCipheriv('aes-256-gcm',keyBytes(key),iv)
  cipher.setAAD(header)
  await temporary(async encrypted=>{
    await writeFile(encrypted,header,{flag:'wx',mode:0o600})
    await pipeline(createReadStream(file),cipher,createWriteStream(encrypted,{flags:'a'}))
    await appendFile(encrypted,cipher.getAuthTag())
    const body = await openAsBlob(encrypted,{type:'application/octet-stream'})
    for (let attempt=0;attempt<3;attempt++) {
      const response = await send(url,{
        method:'PUT', headers:{Authorization:'Bearer '+token}, body,
        redirect:'error',signal:AbortSignal.timeout(120000),
      }).catch(()=>null)
      await response?.body?.cancel().catch(()=>{})
      if (response && [200,201,204].includes(response.status)) return
      if (response && response.status<500 && ![408,429].includes(response.status)) break
      if (attempt<2) await wait(1000 * 2**attempt)
    }
    throw new Error('Uzak yedek aktarımı başarısız. Yerel yedek korundu.')
  })
  return true
}

// Verify the entire authentication tag before handing any records to the database.
export async function withDecryptedBackup<T>(file:string,work:(plain:string)=>Promise<T>,key=process.env.BACKUP_REMOTE_KEY) {
  const handle = await open(file,'r')
  const header = Buffer.alloc(headerSize)
  const tag = Buffer.alloc(tagSize)
  let end:number
  try {
    end = (await handle.stat()).size - tagSize
    if (end<=headerSize || (await handle.read(header,0,headerSize,0)).bytesRead!==headerSize ||
        !header.subarray(0,magic.length).equals(magic) || (await handle.read(tag,0,tagSize,end)).bytesRead!==tagSize)
      throw new Error('Geçersiz şifreli yedek.')
  } finally { await handle.close() }
  const decipher = createDecipheriv('aes-256-gcm',keyBytes(key),header.subarray(magic.length))
  decipher.setAAD(header)
  decipher.setAuthTag(tag)
  return temporary(async plain=>{
    await pipeline(createReadStream(file,{start:headerSize,end:end-1}),decipher,
      createWriteStream(plain,{flags:'wx',mode:0o600}))
    return work(plain)
  })
}
