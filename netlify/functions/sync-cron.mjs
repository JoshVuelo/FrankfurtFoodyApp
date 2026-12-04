// Every 30 minutes (UTC): if spots still need collecting or a monthly refresh is due,
// start the background sync. Cheap no-op otherwise.
import { kickSync } from '../../lib/api.mjs'

export default async (req, context) => {
  const origin = Netlify.env.get('URL') || context.site?.url
  const result = await kickSync(origin)
  console.log('cron kick', JSON.stringify(result))
}

export const config = { schedule: '*/30 * * * *' }
