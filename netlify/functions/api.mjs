import { handleApi } from '../../lib/api.mjs'

export default async (req) => {
  try {
    return await handleApi(req)
  } catch (err) {
    console.error(err)
    return new Response(JSON.stringify({ error: err.message }), { status: 500, headers: { 'content-type': 'application/json' } })
  }
}

export const config = { path: '/api/*' }
