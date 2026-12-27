import {z} from 'zod'
import {fits,clearFilter,type Vehicle} from './auto-parts'

export function vehicleKey(input:string){
  return input.replace(/[ıİ]/g,'I').toUpperCase().replace(/[\s-]/g,'')
}

const code=z.string().max(40).transform(vehicleKey)
const field=z.string().trim().min(1).max(90)
export const vehicleSchema=z.object({
  customerId:z.string().min(1).max(20),
  plate:code.pipe(z.string().regex(/^(?:[A-Z0-9]{3,16})?$/)),
  vin:code.pipe(z.string().regex(/^(?:[A-HJ-NPR-Z0-9]{17})?$/)),
  make:field,model:field,year:z.number().int().min(1900).max(2100),engine:field,
}).refine(v=>!!(v.plate||v.vin))
export const vehicleRef=z.object({id:z.uuid(),revision:z.uuid()})
export type CustomerVehicle=z.infer<typeof vehicleSchema>&z.infer<typeof vehicleRef>
export function vehicleFits(row:Vehicle,v:Pick<CustomerVehicle,'make'|'model'|'engine'|'year'>){
  return fits(row,{...clearFilter,make:v.make,model:v.model,engine:v.engine,year:String(v.year)})
}
