import { Hono } from 'hono'
import { wholesaleRoutes } from './routes/wholesale'
import {vehicleRoutes} from './routes/vehicles'
import {isStaff} from '../lib/roles'
import { HTTPException } from 'hono/http-exception'
import { bodyLimit } from 'hono/body-limit'
import { compress } from 'hono/compress'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { secureHeaders } from 'hono/secure-headers'
import { authMiddleware } from './middleware/auth'
import { authRateLimit, rateLimitMiddleware } from './middleware/rate-limit'
import { tenantMiddleware } from './middleware/tenant'
import { authRoutes } from './routes/auth'
import { auditRoutes } from './routes/audit'
import { crmRoutes } from './routes/crm'
import { currentAccountsRoutes } from './routes/current-accounts'
import { financeRoutes } from './routes/finance'
import { invoicesRoutes } from './routes/invoices'
import { productsRoutes } from './routes/products'
import { purchaseOrdersRoutes } from './routes/purchase-orders'
import { quotationsRoutes } from './routes/quotations'
import { reportsRoutes } from './routes/reports'
import { journalRoutes } from './routes/journal'
import { instrumentRoutes } from './routes/instruments'
import { personnelRoutes } from './routes/personnel'
import { settingsRoutes } from './routes/settings'
import { stockRoutes } from './routes/stock'
import { usersRoutes } from './routes/users'

export const app = new Hono().basePath('/api')

const appOrigin = process.env.APP_ORIGIN ?? 'http://localhost:3000'

app.use(
  '*',
  cors({
    origin: appOrigin,
    credentials: true,
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Refresh-Token', 'X-Tenant-Id'],
  }),
)
app.use('*', compress())
app.use(
  '*',
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
    },
    xFrameOptions: 'DENY',
    xContentTypeOptions: 'nosniff',
    referrerPolicy: 'strict-origin-when-cross-origin',
  }),
)
app.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store')
  const origin = c.req.header('Origin')
  if (!['GET','HEAD','OPTIONS'].includes(c.req.method) && origin && origin !== appOrigin) {
    return c.json({ error: 'Forbidden origin' }, 403)
  }
  await next()
})
app.use('*', rateLimitMiddleware)
app.use('*', bodyLimit({ maxSize: 2 * 1024 * 1024 }))
app.use('*', logger())

app.use('/auth/login', authRateLimit)
app.use('/auth/login/verify', authRateLimit)
app.use('/auth/refresh', authRateLimit)
app.route('/auth', authRoutes)

app.use('*', authMiddleware)
app.use('*', tenantMiddleware)
app.use('*',async(c,next)=>{
  if(isStaff(c.get('user')?.role)){
    const route=c.req.method+' '+c.req.path
    if(!['GET /api/wholesale/work','POST /api/wholesale/lookup','POST /api/wholesale'].includes(route))
      return c.json({error:'Bu işlem için yetkiniz yok.'},403)
  }
  await next()
})
app.route('/audit-logs', auditRoutes)
app.route('/products', productsRoutes)
app.route('/invoices', invoicesRoutes)
app.route('/wholesale', wholesaleRoutes)
app.route('/vehicles',vehicleRoutes)
app.route('/quotations', quotationsRoutes)
app.route('/purchase-orders', purchaseOrdersRoutes)
app.route('/current-accounts', currentAccountsRoutes)
app.route('/finance', financeRoutes)
app.route('/crm', crmRoutes)
app.route('/stock', stockRoutes)
app.route('/settings', settingsRoutes)
app.route('/reports', reportsRoutes)
app.route('/journal', journalRoutes)
app.route('/instruments', instrumentRoutes)
app.route('/personnel',personnelRoutes)
app.route('/users', usersRoutes)

app.notFound((c) => c.json({ error: 'Not found' }, 404))

app.onError((error, c) => {
  if (error instanceof HTTPException && error.status < 500) return c.json({ error: error.message }, error.status)
  console.error('API request failed', c.req.method, error.name)
  return c.json({ error: 'Internal server error' }, 500)
})

export default app
