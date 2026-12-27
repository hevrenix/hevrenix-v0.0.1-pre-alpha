import {expect,it} from 'vitest'
import {vehicleFits,vehicleKey,vehicleSchema} from '../../../lib/customer-vehicles'

const data={customerId:'A',plate:' 34 te-012 ',vin:'',make:'Fiat',model:'Egea',year:2016,engine:'1.3'}
it('normalizes registration identifiers without dropping leading zeros',()=>{
  expect(vehicleKey(data.plate)).toBe('34TE012')
  expect(vehicleSchema.parse(data).plate).toBe('34TE012')
  expect(vehicleSchema.parse({...data,plate:'',vin:'test1234567890123'}).vin).toBe('TEST1234567890123')
})
it('requires a usable identifier, model year and engine',()=>{
  for(const patch of [{plate:' '},{vin:'123'},{vin:'II123456789012345'},{engine:' '},{year:0},{plate:'AB%12'}])
    expect(vehicleSchema.safeParse({...data,...patch}).success).toBe(false)
})
it('checks the selected vehicle against all fitment fields',()=>{
  const row={...data,from:2016,to:2018,source:'demo'}
  expect(vehicleFits(row,data)).toBe(true)
  for(const patch of [{make:'Test'},{model:'Test'},{year:2019},{engine:'1.6'}])
    expect(vehicleFits(row,{...data,...patch})).toBe(false)
})
