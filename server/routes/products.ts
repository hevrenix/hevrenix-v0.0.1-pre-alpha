import { productImport,priceChanges } from '../../lib/product-import'
import { blankPart,partSchema } from '../../lib/auto-parts'
import { randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { and, asc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/client'
import { productCategories, products, stockMovements, users, warehouses } from '../db/schema'
import { audit } from '../lib/audit'
import { clientAddress } from '../lib/request'
import { cached, invalidate, tenantCacheKey, tenantCachePattern } from '../lib/cache'
import { insertWithGeneratedId, isUniqueViolation, nextSequenceId } from '../lib/ids'
import { attachProductStocks, getProductStock, resolveDefaultWarehouseId } from '../lib/rules'
import { notifyLowStock, price, stockBalance, stockCount, stockQuantity, taxRate } from '../lib/inventory'
import { created, fail, ok, pagination } from '../lib/http'
import { requireRole } from '../middleware/auth'
import { validate } from '../middleware/validate'
import {counterQuery,searchCounter} from '../lib/parts-counter'

const productSchema = z.object({
  name: z.string().trim().min(2).max(255),
  sku: z.string().trim().min(2).max(100),
  barcode: z.string().trim().max(50).nullish(),
  category: z.string().trim().max(100).nullish(),
  categoryId: z.string().uuid().optional().nullable(),
  brand: z.string().trim().max(100).nullish(),
  unit: z.string().trim().min(1).max(30),
  costPrice: price,
  salePrice: price,
  taxRate,
  reorderPoint: stockCount,
  status: z.enum(['active', 'passive', 'draft', 'archived']),
  description: z.string().optional().nullable(),
})

// Keep creation defaults out of partial updates, especially when archiving a product.
const createSchema = productSchema.extend({
  unit: productSchema.shape.unit.default('Adet'),
  costPrice: price.default(0),
  salePrice: price.default(0),
  taxRate: productSchema.shape.taxRate.default(20),
  reorderPoint: productSchema.shape.reorderPoint.default(0),
  status: productSchema.shape.status.default('active'),
  openingStock: stockQuantity.default(0),
})
const updateSchema = productSchema.partial().extend({
  stockAdjustment: z.object({ expectedStock: stockQuantity, newStock: stockQuantity }).optional(),
})
const categorySchema = z.object({
  name: z.string().trim().min(2).max(100),
})

export const productsRoutes = new Hono()

productsRoutes.post('/counter',requireRole('admin','manager'),validate(counterQuery),async c=>{
  const tenant=c.get('tenantId')
  if(!tenant) return fail(c,403,'İşletme gerekli.')
  return ok(c,await searchCounter(tenant,c.get('validatedBody') as z.infer<typeof counterQuery>))
})

const savePart = z.object({ revision:z.uuid().nullable(), part:partSchema.nullable() })
productsRoutes.put('/:id/part',requireRole('admin','manager'),validate(savePart),async c=>{
  const tenant = c.get('tenantId')
  if (!tenant) return fail(c,403,'İşletme gerekli.')
  const id=c.req.param('id')
  const {part,revision}=c.get('validatedBody') as z.infer<typeof savePart>
  const [row]=await db.update(products).set({
    part:part?{...part,revision:randomUUID()}:null, updatedAt:new Date(),
  }).where(and(eq(products.id,id),eq(products.tenantId,tenant),eq(products.status,'active'),
    sql`(${products.part}->>'revision') is not distinct from ${revision}::text`))
    .returning({part:products.part})
  if (!row) return fail(c,409,'Kart değişmiş veya kullanılamıyor. Sayfayı yenileyin.')
  await invalidate(tenantCachePattern('products:list',tenant))
  await audit({userId:c.get('user')?.id,action:'update',entity:'product',entityId:id,
    newValues:{part:row.part},ip:clientAddress(c)})
  return ok(c,row)
})

async function resolveCategoryId(
  input?: string | null,
  existingId?: string | null,
  tenantId?: string,
  exec: Pick<typeof db, 'select' | 'insert'> = db,
) {
  if (existingId) {
    const [existingCategory] = await exec
      .select({ id: productCategories.id })
      .from(productCategories)
      .where(
        and(
          eq(productCategories.id, existingId),
          ...(tenantId ? [eq(productCategories.tenantId, tenantId)] : []),
        ),
      )
    return existingCategory?.id
  }

  if (!input) {
    return undefined
  }

  const [existing] = await exec
    .select()
    .from(productCategories)
    .where(
      and(
        eq(productCategories.name, input),
        ...(tenantId ? [eq(productCategories.tenantId, tenantId)] : []),
      ),
    )
  if (existing) {
    return existing.id
  }

  const [createdCategory] = await exec
    .insert(productCategories)
    .values({ tenantId, name: input })
    .returning()
  return createdCategory.id
}

productsRoutes.get('/', async (c) => {
  const tenantId = c.get('tenantId')
  const search = c.req.query('search')
  const category = c.req.query('category')
  const status = c.req.query('status')
  const { page, limit, offset } = pagination(c)

  const filters: SQL[] = [
    tenantId ? eq(products.tenantId, tenantId) : undefined,
    search
      ? or(ilike(products.name, `%${search}%`), ilike(products.sku, `%${search}%`))
      : undefined,
    category ? eq(products.categoryId, category) : undefined,
    status ? eq(products.status, status) : undefined,
  ].filter((filter): filter is SQL => filter !== undefined)

  const cacheKey = tenantCacheKey(
    'products:list',
    tenantId,
    search ?? '',
    category ?? '',
    status ?? '',
    page,
    limit,
  )
  const { items, total } = await cached(cacheKey, 120, async () => {
    const [result, countResult, categories] = await Promise.all([
      db
        .select()
        .from(products)
        .where(filters.length ? and(...filters) : undefined)
        .orderBy(asc(products.id))
        .limit(limit)
        .offset(offset),
      db
        .select({ count: sql<string>`count(*)` })
        .from(products)
        .where(filters.length ? and(...filters) : undefined),
      db.select().from(productCategories).where(tenantId ? eq(productCategories.tenantId, tenantId) : undefined),
    ])

    const categoryMap = new Map(categories.map((item) => [item.id, item.name]))
    const withStocks = await attachProductStocks(result)

    return {
      items: withStocks.map((item) => ({
        ...item,
        category: item.categoryId ? categoryMap.get(item.categoryId) ?? '' : '',
        stock: item.totalStock,
        supplierPrice: Number(item.costPrice ?? 0),
      })),
      total: Number(countResult[0]?.count ?? 0),
    }
  })

  return ok(
    c,
    items,
    { total, page, limit, pages: Math.ceil(total / limit) },
  )
})

productsRoutes.get('/low-stock', async (c) => {
  const tenantId = c.get('tenantId')
  if(c.req.query('preview')==='1'){
    if(!tenantId) return fail(c,403,'İşletme gerekli.')
    const balance=sql<number>`coalesce(sum(case when ${stockMovements.type}='out'
      then -${stockMovements.qty} else ${stockMovements.qty} end),0)`.mapWith(Number)
    return ok(c,await db.select({
      id:products.id,name:products.name,unit:products.unit,status:products.status,
      reorderPoint:products.reorderPoint,stock:balance,
    }).from(products).leftJoin(stockMovements,and(eq(stockMovements.productId,products.id),
      eq(stockMovements.tenantId,tenantId)))
      .where(and(eq(products.tenantId,tenantId),eq(products.status,'active')))
      .groupBy(products.id).having(sql`${balance}<=${products.reorderPoint}`)
      .orderBy(products.id).limit(4))
  }
  const result = await db
    .select()
    .from(products)
    .where(tenantId ? eq(products.tenantId, tenantId) : undefined)
  const withStocks = await attachProductStocks(result)
  return ok(c, withStocks.filter((item) => item.totalStock <= Number(item.reorderPoint)))
})

productsRoutes.get('/categories', async (c) => {
  const tenantId = c.get('tenantId')
  return ok(
    c,
    await db.select().from(productCategories).where(tenantId ? eq(productCategories.tenantId, tenantId) : undefined),
  )
})

productsRoutes.post('/categories', requireRole('admin', 'manager'), validate(categorySchema), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof categorySchema>
  const tenantId = c.get('tenantId')
  const [existing] = await db
    .select()
    .from(productCategories)
    .where(
      and(
        eq(productCategories.name, body.name),
        ...(tenantId ? [eq(productCategories.tenantId, tenantId)] : []),
      ),
    )
  if (existing) {
    return ok(c, existing)
  }

  const [createdCategory] = await db
    .insert(productCategories)
    .values({ tenantId, name: body.name })
    .returning()
  await invalidate(tenantCachePattern('products:list', tenantId))
  return created(c, createdCategory)
})

productsRoutes.delete('/categories/:id', requireRole('admin'), async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  await db
    .delete(productCategories)
    .where(
      and(
        eq(productCategories.id, id),
        ...(tenantId ? [eq(productCategories.tenantId, tenantId)] : []),
      ),
    )
  await invalidate(tenantCachePattern('products:list', tenantId))
  return ok(c, { id })
})

productsRoutes.get('/:id', async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  const [product] = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.id, id),
        ...(tenantId ? [eq(products.tenantId, tenantId)] : []),
      ),
    )
  if (!product) {
    return fail(c, 404, 'Product not found')
  }

  const totalStock = await getProductStock(product.id, tenantId)
  const [category] = product.categoryId
    ? await db
        .select()
        .from(productCategories)
        .where(
          and(
            eq(productCategories.id, product.categoryId),
            ...(tenantId ? [eq(productCategories.tenantId, tenantId)] : []),
          ),
        )
    : [null]
  const warehouseItems = await db
    .select()
    .from(warehouses)
    .where(tenantId ? eq(warehouses.tenantId, tenantId) : undefined)
  const warehouseMap = new Map(warehouseItems.map((warehouse) => [warehouse.id, warehouse.name]))
  const userItems = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(tenantId ? eq(users.tenantId, tenantId) : undefined)
  const userMap = new Map(userItems.map((user) => [user.id, user.name]))
  const movements = await db
    .select()
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.productId, product.id),
        ...(tenantId ? [eq(stockMovements.tenantId, tenantId)] : []),
      ),
    )

  return ok(c, {
    ...product,
    category: category?.name ?? '',
    stock: totalStock,
    totalStock,
    supplierPrice: Number(product.costPrice ?? 0),
    stockMovements: movements.map((movement) => ({
      ...movement,
      qty: Number(movement.qty),
      product: product.name,
      sku: product.sku,
      warehouse: movement.warehouseId ? warehouseMap.get(movement.warehouseId) ?? movement.warehouseId : 'Merkez Depo',
      relatedDoc: movement.relatedDocId,
      user: movement.createdBy ? userMap.get(movement.createdBy) ?? 'ERP Lite' : 'ERP Lite',
      date: movement.createdAt.toISOString().slice(0, 10),
    })),
  })
})

productsRoutes.get('/:id/stock', async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  const [product] = await db
    .select({ id: products.id })
    .from(products)
    .where(
      and(
        eq(products.id, id),
        ...(tenantId ? [eq(products.tenantId, tenantId)] : []),
      ),
    )

  if (!product) {
    return fail(c, 404, 'Product not found')
  }

  const rows = await db
    .select({
      warehouseId: stockMovements.warehouseId,
      qty: sql<string>`coalesce(sum(case when ${stockMovements.type} = 'out' then -${stockMovements.qty} else ${stockMovements.qty} end), 0)`,
    })
    .from(stockMovements)
    .where(
      and(
        eq(stockMovements.productId, id),
        ...(tenantId ? [eq(stockMovements.tenantId, tenantId)] : []),
      ),
    )
    .groupBy(stockMovements.warehouseId)

  return ok(c, rows)
})

productsRoutes.post('/import-prices',requireRole('admin','manager'),validate(priceChanges),async c=>{
  const tenant=c.get('tenantId')
  if(!tenant) return fail(c,403,'İşletme gerekli.')
  const rows=c.get('validatedBody') as z.infer<typeof priceChanges>
  const saved=await db.transaction(async tx=>{
    const current=await tx.select({id:products.id,sku:products.sku,cost:products.costPrice,sale:products.salePrice})
      .from(products).where(and(eq(products.tenantId,tenant),eq(products.status,'active'),
        inArray(products.id,rows.map(r=>r.id)))).orderBy(products.id).for('update')
    const byId=new Map(current.map(p=>[p.id,p]))
    for(const row of rows) {
      const p=byId.get(row.id)
      if(!p||p.sku!==row.sku||Number(p.cost)!==row.oldCost||Number(p.sale)!==row.oldSale) return false
    }
    const values=sql.join(rows.map(r=>sql`(${r.id}::text,${r.costPrice}::numeric,${r.salePrice}::numeric)`),sql`, `)
    await tx.execute(sql`update ${products} as p set cost_price=v.cost, sale_price=v.sale, updated_at=now()
      from (values ${values}) as v(id,cost,sale) where p.id=v.id and p.tenant_id=${tenant}`)
    return true
  })
  if(!saved) return fail(c,409,'Ürün veya fiyat değişti. Hiçbir fiyat kaydedilmedi. Sayfayı yenileyip dosyayı yeniden seçin.')
  await invalidate(tenantCachePattern('products:list',tenant))
  await invalidate(tenantCachePattern('stock:summary',tenant))
  await audit({ip:clientAddress(c),userId:c.get('user')?.id,entity:'products_import',action:'update',newValues:{rows}})
  return ok(c,{count:rows.length})
})

productsRoutes.post('/import', requireRole('admin', 'manager'), validate(productImport), async (c) => {
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'İşletme gerekli.')
  const rows = c.get('validatedBody') as z.infer<typeof productImport>
  try {
    const conflict = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${tenantId}))`)
      const [existing] = await tx.select({ sku: products.sku }).from(products).where(and(
        eq(products.tenantId, tenantId),
        or(inArray(products.sku, rows.map((row) => row.sku)),
          inArray(products.barcode, rows.map((row) => row.barcode).filter(Boolean))),
      )).limit(1)
      if (existing) return existing
      await tx.insert(products).values(rows.map(({shelf='',makerCode='',group='',oem=[],...row}) => ({
        part:shelf||makerCode||group||oem.length?{...blankPart,shelf,makerCode,group,oem,revision:randomUUID()}:null,
        ...row, id: 'XL' + randomUUID().replaceAll('-', '').slice(0,18), tenantId,
        barcode: row.barcode || null, costPrice: String(row.costPrice),
        salePrice: String(row.salePrice), taxRate: String(row.taxRate),
      })))
    })
    if (conflict) return fail(c, 409, 'SKU veya barkod kayıtlı (' + conflict.sku + '). Hiçbir ürün eklenmedi.')
  } catch (error) {
    if (isUniqueViolation(error)) return fail(c, 409, 'Tekrarlı kayıt. Hiçbir ürün eklenmedi.')
    throw error
  }
  await invalidate(tenantCachePattern('products:list', tenantId))
  await invalidate(tenantCachePattern('stock:summary', tenantId))
  await audit({ ip: clientAddress(c), userId: c.get('user')?.id, entity: 'products_import', action: 'create', newValues: { count: rows.length } })
  return created(c, { count: rows.length })
})

productsRoutes.post('/', requireRole('admin', 'manager'), validate(createSchema), async (c) => {
  const body = c.get('validatedBody') as z.infer<typeof createSchema>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'İşletme gerekli.')
  const userId = c.get('user')?.id
  const [existingSku] = await db.select({ id: products.id }).from(products)
    .where(and(eq(products.sku, body.sku), eq(products.tenantId, tenantId)))
  if (existingSku) return fail(c, 409, 'Product SKU already exists')

  let productRow: typeof products.$inferSelect | undefined
  try {
    await insertWithGeneratedId(
      async () =>
        (await db.select({ id: products.id }).from(products)
          .where(eq(products.tenantId, tenantId))).map((item) => item.id),
      (ids) => nextSequenceId(ids, 'PRD', tenantId),
      (nextId) => db.transaction(async tx => {
        const categoryId = await resolveCategoryId(body.category, body.categoryId, tenantId, tx)
        if (body.categoryId && !categoryId) return
        const [row] = await tx.insert(products).values({
          id: nextId,
          tenantId,
          name: body.name,
          sku: body.sku,
          barcode: body.barcode,
          categoryId,
          brand: body.brand,
          unit: body.unit,
          costPrice: String(body.costPrice),
          salePrice: String(body.salePrice),
          taxRate: String(body.taxRate),
          reorderPoint: body.reorderPoint,
          status: body.status,
          description: body.description,
        }).returning()
        if (body.openingStock > 0) {
          await tx.insert(stockMovements).values({
            tenantId,
            productId: row.id,
            warehouseId: await resolveDefaultWarehouseId(tenantId, tx),
            type: 'in',
            qty: String(body.openingStock),
            unitCost: String(body.costPrice),
            note: 'Açılış stok bakiyesi',
            createdBy: userId,
          })
        }
        productRow = row
      }),
    )
  } catch (error) {
    if (isUniqueViolation(error)) return fail(c, 409, 'Product already exists')
    throw error
  }
  if (!productRow) return fail(c, 404, 'Category not found')
  if (body.openingStock > 0) notifyLowStock(tenantId, productRow, body.openingStock)
  await invalidate(tenantCachePattern('products:list', tenantId))
  await invalidate(tenantCachePattern('stock:summary', tenantId))
  await audit({
    userId,
    action: 'create',
    entity: 'product',
    entityId: productRow.id,
    newValues: productRow,
    ip: clientAddress(c),
    userAgent: c.req.header('user-agent'),
  })
  return created(c, productRow)
})

productsRoutes.put('/:id', requireRole('admin', 'manager'), validate(updateSchema), async (c) => {
  const id = c.req.param('id')
  const body = c.get('validatedBody') as z.infer<typeof updateSchema>
  const tenantId = c.get('tenantId')
  if (!tenantId) return fail(c, 403, 'İşletme gerekli.')
  const where = and(eq(products.id, id), eq(products.tenantId, tenantId))

  const result = await db.transaction(async tx => {
    const [existing] = await tx.select().from(products).where(where).for('update')
    if (!existing) return { code: 404 as const, error: 'Product not found' }
    if (body.sku && body.sku !== existing.sku) {
      const [duplicate] = await tx.select({ id: products.id }).from(products)
        .where(and(eq(products.sku, body.sku), eq(products.tenantId, tenantId)))
      if (duplicate) return { code: 409 as const, error: 'Product SKU already exists' }
    }
    const adjustment = body.stockAdjustment
    let movement: typeof stockMovements.$inferInsert | undefined
    if (adjustment && adjustment.newStock !== adjustment.expectedStock) {
      const warehouseId = await resolveDefaultWarehouseId(tenantId, tx)
      const { total, available } = await stockBalance(tx, tenantId, id, warehouseId)
      if (total !== adjustment.expectedStock) {
        return { code: 409 as const, error: 'Stok miktarı değişti. Ürün kartını yenileyin.' }
      }
      const delta = Number((adjustment.newStock - total).toFixed(3))
      if (delta < 0 && available < -delta) {
        return { code: 422 as const, error: 'Varsayılan depoda yeterli stok yok.' }
      }
      movement = {
        tenantId, productId: id, warehouseId, type: delta > 0 ? 'in' : 'out',
        qty: String(Math.abs(delta)), unitCost: String(body.costPrice ?? existing.costPrice),
        note: 'Ürün kartı stok düzeltmesi', createdBy: c.get('user')?.id,
      }
    }
    const categoryId = await resolveCategoryId(body.category, body.categoryId, tenantId, tx)
    if (body.categoryId && !categoryId) return { code: 404 as const, error: 'Category not found' }
    const [product] = await tx.update(products).set({
      name: body.name,
      sku: body.sku,
      barcode: body.barcode,
      categoryId,
      brand: body.brand,
      unit: body.unit,
      costPrice: body.costPrice != null ? String(body.costPrice) : undefined,
      salePrice: body.salePrice != null ? String(body.salePrice) : undefined,
      taxRate: body.taxRate != null ? String(body.taxRate) : undefined,
      reorderPoint: body.reorderPoint,
      status: body.status,
      description: body.description,
      updatedAt: new Date(),
    }).where(where).returning()
    if (movement) await tx.insert(stockMovements).values(movement)
    return { product, adjustedStock: movement ? adjustment?.newStock : undefined }
  }).catch(error => {
    if (isUniqueViolation(error)) return { code: 409 as const, error: 'Product already exists' }
    throw error
  })
  if (result.code) return fail(c, result.code, result.error)
  if (result.adjustedStock != null) notifyLowStock(tenantId, result.product, result.adjustedStock)
  await invalidate(tenantCachePattern('products:list', tenantId))
  await invalidate(tenantCachePattern('stock:summary', tenantId))
  return ok(c, result.product)
})

productsRoutes.delete('/:id', requireRole('admin', 'manager'), async (c) => {
  const id = c.req.param('id')
  const tenantId = c.get('tenantId')
  const [existingProduct] = await db
    .select({ id: products.id })
    .from(products)
    .where(
      and(
        eq(products.id, id),
        ...(tenantId ? [eq(products.tenantId, tenantId)] : []),
      ),
    )
  if (!existingProduct) {
    return fail(c, 404, 'Product not found')
  }
  await db
    .update(products)
    .set({ status: 'archived', updatedAt: new Date() })
    .where(
      and(
        eq(products.id, id),
        ...(tenantId ? [eq(products.tenantId, tenantId)] : []),
      ),
    )
  await invalidate(tenantCachePattern('products:list', tenantId))
  return ok(c, { id, status: 'archived' })
})
