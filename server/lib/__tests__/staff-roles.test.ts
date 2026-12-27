import {describe,it,expect} from 'vitest'
import {accountRoles,allowsAction,isRole,isStaff} from '../../../lib/roles'

describe('Toptan satış yetkileri',()=>{
  const actions=['price','sale','payment','ship','deliver','return','claim','supplier','release']
  const expected={
    admin:actions,manager:actions,sales:[],counter:['sale'],cashier:['payment'],warehouse:['ship','deliver'],
  }
  it.each(accountRoles)('%s rolünün işlem sınırlarını korur',role=>{
    expect(isRole(role)).toBe(true)
    expect(actions.filter(action=>allowsAction(role,action))).toEqual(expected[role])
  })
  it('bilinmeyen rol ve personel işlemlerini reddeder',()=>{
    expect(isRole('staff')).toBe(false)
    expect(allowsAction('staff','sale')).toBe(false)
    for(const role of accountRoles.filter(isStaff)) expect(allowsAction(role,'override')).toBe(false)
  })
})
