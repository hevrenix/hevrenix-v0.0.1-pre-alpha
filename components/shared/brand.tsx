import Image from 'next/image'

export function Brand({ large = false }: { large?: boolean }) {
  const size = large ? 44 : 34
  return (
    <span className="inline-flex items-center gap-2.5 font-bold tracking-[0.08em]">
      <Image src="/hevrenix.png" alt="" width={size} height={size} priority />
      <span className={large ? 'text-2xl' : 'text-lg'}>HEVRENIX</span>
    </span>
  )
}
