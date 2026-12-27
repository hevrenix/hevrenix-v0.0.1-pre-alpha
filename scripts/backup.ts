import postgres from 'postgres'
import { backup, restore } from '../server/lib/backup'
import { uploadBackup, withDecryptedBackup } from '../server/lib/remote-backup'
import { sql } from '../server/db/client'

async function main() {
  if (process.argv[2] !== 'restore') {
    const archive = await backup()
    console.log(archive)
    if (process.argv[2] === 'remote') {
      if (!await uploadBackup(archive)) throw new Error('Uzak yedek ayarları gerekli.')
      console.log('Şifreli uzak yedek aktarıldı.')
    }
    return
  }
  const url = process.env.RESTORE_DATABASE_URL
  const file = process.argv[3]
  if (!url || url === process.env.DATABASE_URL || !file) throw new Error('Ayrı RESTORE_DATABASE_URL ve yedek dosyası gerekli')
  const target = postgres(url, { max: 1 })
  try {
    if (file.endsWith('.enc')) await withDecryptedBackup(file,plain=>restore(plain,target))
    else await restore(file,target)
  } finally { await target.end() }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1 }).finally(() => sql.end())
