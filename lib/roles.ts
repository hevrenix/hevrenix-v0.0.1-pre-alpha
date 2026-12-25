export const staffRoles=['counter','cashier','warehouse'] as const
export const accountRoles=['admin','manager','sales',...staffRoles] as const
export type AccountRole=typeof accountRoles[number]
export type StaffRole=typeof staffRoles[number]
export function isStaff(role:unknown):role is StaffRole {
  return staffRoles.some(r=>r===role)
}
export function isRole(role:unknown):role is AccountRole {
  return accountRoles.some(r=>r===role)
}
export const roleLabels:Record<AccountRole,string>={
  admin:'Sistem yöneticisi',manager:'Yönetici',sales:'Satış (mevcut yetkiler)',
  counter:'Tezgahtar',cashier:'Kasiyer',warehouse:'Depo personeli',
}
export const duties:Record<StaffRole,string>={
  counter:'Parça arar ve tanımlı fiyatlarla satış yapar. Ödeme tarihi bugündür.',
  cashier:'Açık toptan satışlar için TL kasasına tahsilat alır.',
  warehouse:'Kalan ürünleri hazırlar, sevk ve teslim kaydı girer.',
}
export function allowsAction(role:string,kind:string){
  if(role==='admin'||role==='manager') return true
  if(role==='counter') return kind==='sale'
  if(role==='cashier') return kind==='payment'
  return role==='warehouse'&&(kind==='ship'||kind==='deliver')
}
